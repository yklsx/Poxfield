import { z } from "zod";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import {
  NodeRegistry,
  defineDeterministicNode,
  defineSemanticNode,
  type WorkflowDefinition,
} from "@/lib/workflow/engine";
import type { ModelProvider } from "@/lib/workflow/model-provider-contracts";
import type { ForgeCardIR } from "@/modules/data-foundation/forge-compiler/contracts";
import {
  basicAnalysisHandoffV7Schema,
  basicAnalysisHandoffV9Schema,
  type RoleAwareBasicHandoff as BasicAnalysisHandoffV7,
} from "../01-basic-analysis/basic-v2";
import { basicCardScoresSchema, validateBasicCardScores } from "../01-basic-analysis/card-scores";
import {
  buildMechanismsV2,
  mechanismsV2Schema,
  MECHANISM_ENGINE_V2_VERSION,
} from "./synergies/mechanism-engine-v2";
import {
  D13_RETRIEVAL_V3_VERSION,
  S23_COMBO_ASSESSMENT_V2_VERSION,
  assessComboCandidatesV2,
  comboPrerequisiteBucketSchema,
  d13RetrievalV3ResultSchema,
  evaluateCombosDeterministicallyV3,
  groupComboRoutesV2,
  retrieveComboCandidatesV3,
  validateExternalComboSnapshotIntegrity,
  type ComboAssessmentV2Input,
} from "./combos/combo-v2";
import {
  COMBO_FEATURE_SCORE_POLICY_VERSION,
  comboFeatureScoreBreakdownSchema,
  helperTriggerKindSchema,
  spellbookBracketTagSchema,
} from "./combos/combo-feature-scoring";
import type { SpellbookVariantMetadataSnapshot } from "./combos/spellbook-metadata-v2";
import {
  S24_INITIAL_PLAN_V2_SEMANTIC_MANIFEST,
  S24_INITIAL_PLAN_V2_VERSION,
  assembleInitialPlanV2,
  executeS24WithModelProvider,
  initialPlanCandidatesV2Schema,
  type InitialPlanCandidatesV2,
} from "./initial-plan/plan-v2";
import {
  archetypeClassificationV2Schema,
  archetypeClassificationV3Schema,
  classifyDeckArchetypeV3,
  classifyDeckArchetypeV2,
} from "./archetype-classifier-v2";
import {
  S25_ENGINE_DISCOVERY_V1_IMPORT_MANIFEST,
  S25_ENGINE_DISCOVERY_V1_SEMANTIC_MANIFEST,
  S25_ENGINE_DISCOVERY_V1_VERSION,
  executeS25WithModelProvider,
  s25EngineDiscoveryResultSchema,
  verifyS25DiscoveryResultIntegrity,
  type S25EngineDiscoveryResult,
} from "./engine-discovery/engine-discovery-v1";

export const M2_INPUT_V2_VERSION = "2.2.0" as const;
export const M2_HANDOFF_V2_VERSION = "2.2.0" as const;
export const M2_INPUT_V4_VERSION = "2.3.0" as const;
export const M2_HANDOFF_V4_VERSION = "2.3.0" as const;

const text = z.string().min(1);
const sha = z.string().regex(/^[a-f0-9]{64}$/);

export const advancedCardScoreLinksV2Schema = z.strictObject({
  schemaVersion: z.literal("AdvancedCardScoreLinks@2"),
  visibility: z.literal("internal"),
  scorePackageHash: sha,
  entries: z.array(
    z.strictObject({
      kind: z.enum([
        "plan-claim",
        "combo-candidate",
        "combo-route",
        "relation",
        "anti-synergy",
        "chain",
        "candidate-loop",
        "discovered-engine",
      ]),
      targetId: text,
      status: z.enum(["candidate", "supported", "unresolved", "rejected", "contested"]),
      references: z
        .array(
          z.strictObject({
            oracleId: text,
            role: z.enum([
              "ability-evidence",
              "component",
              "from",
              "to",
              "matched-object",
              "participant",
            ]),
          }),
        )
        .min(1),
    }),
  ),
});

export const advancedAnalysisHandoffV4Schema = z.strictObject({
  schemaVersion: z.enum(["AdvancedAnalysisHandoff@4", "AdvancedAnalysisHandoff@5"]),
  visibility: z.literal("internal"),
  snapshotHash: sha,
  basicHandoffHash: sha,
  initialPlan: initialPlanCandidatesV2Schema,
  knownCombos: z.strictObject({
    retrieval: d13RetrievalV3ResultSchema,
    evaluationMode: z.enum(["llm-reviewed-legacy", "deterministic-spellbook-v1"]).optional(),
    scoringPolicyVersion: z.literal(COMBO_FEATURE_SCORE_POLICY_VERSION).optional(),
    assessments: z.array(
      z.strictObject({
        candidateId: text,
        verdict: z.enum(["supported", "rejected", "unresolved"]),
        gaps: z.array(text),
        baseValue: z.number().finite().min(0).max(4).nullable(),
        conditionalBaseValue: z.number().finite().min(0).max(4).nullable(),
        gapSeverity: z.enum(["none", "resolvable-in-module3", "blocking"]),
        prerequisiteBucket: comboPrerequisiteBucketSchema.optional(),
        outletKinds: z
          .array(
            z.enum(["game-end", "sustained-restriction", "repeatable-resource", "finite-benefit"]),
          )
          .optional(),
        bracketTag: spellbookBracketTagSchema.nullable().optional(),
        manaValueNeeded: z.number().int().nonnegative().nullable().optional(),
        helperOnly: z.boolean().optional(),
        mandatoryDraw: z.boolean().optional(),
        helperTriggerKinds: z.array(helperTriggerKindSchema).optional(),
        featureScoreBreakdown: comboFeatureScoreBreakdownSchema.optional(),
      }),
    ),
    routeGroups: z.strictObject({
      schemaVersion: z.literal("ComboRouteCandidates@2"),
      routes: z.array(
        z.strictObject({
          routeId: text,
          components: z.array(text),
          templateOracleIds: z.array(text),
          candidateIds: z.array(text),
          maxConditionalValue: z.number().finite().min(0).max(4).nullable(),
        }),
      ),
      overlaps: z.array(
        z.strictObject({
          routes: z.tuple([text, text]),
          sharedOracleIds: z.array(text),
          sharedRole: z.enum(["core-component", "template-or-mana"]),
        }),
      ),
    }),
  }),
  mechanisms: mechanismsV2Schema,
  archetypeClassification: z
    .union([archetypeClassificationV2Schema, archetypeClassificationV3Schema])
    .optional(),
  cardScores: basicCardScoresSchema.optional(),
  cardScoreLinks: advancedCardScoreLinksV2Schema.optional(),
});

export const advancedAnalysisHandoffV6Schema = advancedAnalysisHandoffV4Schema.extend({
  schemaVersion: z.literal("AdvancedAnalysisHandoff@6"),
  discoveredEngines: s25EngineDiscoveryResultSchema,
});
export type AdvancedAnalysisHandoffV6 = z.infer<typeof advancedAnalysisHandoffV6Schema>;

export const advancedAnalysisHandoffAnySchema = z.union([
  advancedAnalysisHandoffV4Schema,
  advancedAnalysisHandoffV6Schema,
]);
export type AdvancedAnalysisHandoffAny = z.infer<typeof advancedAnalysisHandoffAnySchema>;
export type AdvancedAnalysisHandoffV4 = AdvancedAnalysisHandoffAny;

export const ADVANCED_WORKFLOW_V2: WorkflowDefinition = {
  workflowId: "advanced-analysis-development",
  version: "2.1.0",
  inputChannels: { basic: "BasicAnalysisHandoff@7", comboSource: "ExternalComboSnapshot@2" },
  nodes: [
    { nodeId: "M2-INPUT", version: M2_INPUT_V2_VERSION },
    { nodeId: "S-24", version: S24_INITIAL_PLAN_V2_VERSION },
    { nodeId: "D-13", version: D13_RETRIEVAL_V3_VERSION },
    { nodeId: "S-23", version: S23_COMBO_ASSESSMENT_V2_VERSION },
    { nodeId: "S-21", version: MECHANISM_ENGINE_V2_VERSION },
    { nodeId: "M2-HANDOFF", version: M2_HANDOFF_V2_VERSION },
  ],
  edges: [
    { from: "M2-INPUT", to: "S-24" },
    { from: "M2-INPUT", to: "D-13" },
    { from: "M2-INPUT", to: "S-21" },
    { from: "D-13", to: "S-23" },
    { from: "S-24", to: "M2-HANDOFF" },
    { from: "S-23", to: "M2-HANDOFF" },
    { from: "S-21", to: "M2-HANDOFF" },
  ],
  parallelGroups: [
    {
      groupId: "advanced-branches-v2",
      nodeIds: ["S-24", "D-13", "S-21"],
      joinSourceNodeIds: ["S-24", "S-23", "S-21"],
      joinNodeId: "M2-HANDOFF",
    },
  ],
  entryNodeId: "M2-INPUT",
  terminalNodeId: "M2-HANDOFF",
  terminalNodeIds: ["M2-HANDOFF"],
  budgets: { maxNodeExecutions: 6, maxParallelism: 3, maxDurationMs: 60_000 },
};

export const ADVANCED_WORKFLOW_V3: WorkflowDefinition = {
  ...ADVANCED_WORKFLOW_V2,
  version: "3.0.0",
  inputChannels: { ...ADVANCED_WORKFLOW_V2.inputChannels, basic: "BasicAnalysisHandoff@9" },
  nodes: ADVANCED_WORKFLOW_V2.nodes.map((node) =>
    ["M2-INPUT", "M2-HANDOFF"].includes(node.nodeId) ? { ...node, version: "2.2.0" } : node,
  ),
};

export const ADVANCED_WORKFLOW_V4: WorkflowDefinition = {
  workflowId: "advanced-analysis-development",
  version: "4.0.0",
  inputChannels: { basic: "BasicAnalysisHandoff@7", comboSource: "ExternalComboSnapshot@2" },
  nodes: [
    { nodeId: "M2-INPUT", version: M2_INPUT_V4_VERSION },
    { nodeId: "S-24", version: S24_INITIAL_PLAN_V2_VERSION },
    { nodeId: "D-13", version: D13_RETRIEVAL_V3_VERSION },
    { nodeId: "S-23", version: S23_COMBO_ASSESSMENT_V2_VERSION },
    { nodeId: "S-21", version: MECHANISM_ENGINE_V2_VERSION },
    { nodeId: "S-25", version: S25_ENGINE_DISCOVERY_V1_VERSION },
    { nodeId: "M2-HANDOFF", version: M2_HANDOFF_V4_VERSION },
  ],
  edges: [
    { from: "M2-INPUT", to: "S-24" },
    { from: "M2-INPUT", to: "D-13" },
    { from: "M2-INPUT", to: "S-21" },
    { from: "D-13", to: "S-23" },
    { from: "S-23", to: "S-25" },
    { from: "S-21", to: "S-25" },
    { from: "S-24", to: "M2-HANDOFF" },
    { from: "S-25", to: "M2-HANDOFF" },
  ],
  parallelGroups: [
    {
      groupId: "advanced-deterministic-to-s25",
      nodeIds: ["D-13", "S-21"],
      joinSourceNodeIds: ["S-23", "S-21"],
      joinNodeId: "S-25",
    },
    {
      groupId: "advanced-plan-and-discovery-join",
      nodeIds: ["S-24", "D-13"],
      joinSourceNodeIds: ["S-24", "S-25"],
      joinNodeId: "M2-HANDOFF",
    },
  ],
  entryNodeId: "M2-INPUT",
  terminalNodeId: "M2-HANDOFF",
  terminalNodeIds: ["M2-HANDOFF"],
  budgets: { maxNodeExecutions: 7, maxParallelism: 3, maxDurationMs: 600_000 },
};

export const ADVANCED_WORKFLOW_V5: WorkflowDefinition = {
  ...ADVANCED_WORKFLOW_V4,
  version: "5.0.0",
  inputChannels: { ...ADVANCED_WORKFLOW_V4.inputChannels, basic: "BasicAnalysisHandoff@9" },
};

function getSnapshotOracleIds(basic: BasicAnalysisHandoffV7): Set<string> {
  return new Set([
    ...basic.snapshot.commanders.map((c) => c.oracleId),
    ...basic.snapshot.mainboard.map((c) => c.oracleId),
  ]);
}

function assertExactOracleSet(
  actualIds: readonly string[],
  expectedIds: ReadonlySet<string>,
  label: string,
): void {
  const seen = new Set<string>();
  for (const id of actualIds) {
    if (seen.has(id)) {
      throw new Error(`M2-INPUT duplicate Oracle ${id} in ${label}.`);
    }
    if (!expectedIds.has(id)) {
      throw new Error(`M2-INPUT Oracle ${id} in ${label} is outside the pinned deck snapshot.`);
    }
    seen.add(id);
  }
  for (const id of expectedIds) {
    if (!seen.has(id)) {
      throw new Error(`M2-INPUT missing Oracle ${id} in ${label}.`);
    }
  }
}

/**
 * M2-INPUT@2.1.0: Validate BasicAnalysisHandoff@7, construction legality, card-score authority,
 * Oracle set coverage, and ExternalComboSnapshot@2 integrity/alignment BEFORE parallel branches start.
 */
export function validateAdvancedInputsV2(
  raw: unknown,
  roleAware = false,
): {
  basic: BasicAnalysisHandoffV7;
  comboSource: ReturnType<typeof validateExternalComboSnapshotIntegrity>;
} {
  const parsed = z
    .strictObject({
      basic: roleAware ? basicAnalysisHandoffV9Schema : basicAnalysisHandoffV7Schema,
      comboSource: z.unknown(),
    })
    .parse(raw);
  const { basic } = parsed;

  if (!basic.validation.validForAnalysis) {
    const details = basic.validation.errors.map((i) => `${i.code}: ${i.message}`).join("; ");
    throw new Error(
      `M2-INPUT rejected invalid deck construction handoff (${details || "validation.validForAnalysis=false"}).`,
    );
  }

  const snapshotOracleIds = getSnapshotOracleIds(basic);
  assertExactOracleSet(
    basic.cardFacts.map((f) => f.oracleId),
    snapshotOracleIds,
    "basic.cardFacts",
  );
  assertExactOracleSet(
    basic.intrinsicCapabilities.cards.map((c) => c.oracleId),
    snapshotOracleIds,
    "basic.intrinsicCapabilities",
  );

  if (basic.cardScores) {
    validateBasicCardScores(basic.snapshot, basic.cardScores);
  }

  const comboSource = validateExternalComboSnapshotIntegrity(parsed.comboSource);
  if (comboSource.sourceDeckSnapshotHash !== basic.snapshot.contentHash) {
    throw new Error(
      `M2-INPUT comboSource snapshot hash mismatch: basic=${basic.snapshot.contentHash}, comboSource=${comboSource.sourceDeckSnapshotHash}.`,
    );
  }

  return { basic, comboSource };
}

/** Build internal Oracle->mechanism score links covering plan key slots, combo route templates, anti-synergy, and candidate-loop entries. */
export function linkAdvancedCardScoresV2(
  basic: BasicAnalysisHandoffV7,
  payload: {
    initialPlan: InitialPlanCandidatesV2;
    retrieval: z.infer<typeof d13RetrievalV3ResultSchema>;
    assessments: Array<{ candidateId: string; verdict: "supported" | "rejected" | "unresolved" }>;
    routes: ReturnType<typeof groupComboRoutesV2>["routes"];
    mechanisms: z.infer<typeof mechanismsV2Schema>;
    discoveredEngines?: S25EngineDiscoveryResult;
  },
) {
  if (!basic.cardScores) return undefined;
  validateBasicCardScores(basic.snapshot, basic.cardScores);
  const validIds = new Set(basic.cardScores.result.read.records.map((r) => r.oracleId));
  const entries: z.infer<typeof advancedCardScoreLinksV2Schema>["entries"] = [];
  const seenTargets = new Set<string>();
  const add = (
    kind: (typeof entries)[number]["kind"],
    targetId: string,
    refs: Array<{ oracleId: string; role: (typeof entries)[number]["references"][number]["role"] }>,
    status: (typeof entries)[number]["status"],
  ) => {
    const targetKey = `${kind}:${targetId}`;
    if (seenTargets.has(targetKey)) {
      throw new Error(`Duplicate score link target: ${targetKey}.`);
    }
    seenTargets.add(targetKey);
    if (refs.some((r) => !validIds.has(r.oracleId))) {
      throw new Error("Score link references an Oracle outside the selected score package.");
    }
    const unique = [...new Map(refs.map((r) => [`${r.role}:${r.oracleId}`, r])).values()].sort(
      (a, b) => a.role.localeCompare(b.role) || a.oracleId.localeCompare(b.oracleId),
    );
    entries.push({ kind, targetId, status, references: unique });
  };

  for (const phase of payload.initialPlan.phases) {
    add(
      "plan-claim",
      phase.claimId,
      phase.evidence.map((e) => ({ oracleId: e.oracleId, role: "ability-evidence" })),
      "candidate",
    );
  }
  for (const path of payload.initialPlan.paths) {
    const refs = [
      ...path.evidence.map((e) => ({ oracleId: e.oracleId, role: "ability-evidence" as const })),
      ...(path.keySlotOracleIds ?? []).map((oracleId) => ({
        oracleId,
        role: "participant" as const,
      })),
    ];
    add("plan-claim", path.claimId, refs, "candidate");
  }

  const assessmentByCandidate = new Map<
    string,
    { candidateId: string; verdict: "supported" | "rejected" | "unresolved" }
  >();
  for (const assessment of payload.assessments) {
    if (assessmentByCandidate.has(assessment.candidateId)) {
      throw new Error(`Duplicate combo assessment in score linking: ${assessment.candidateId}.`);
    }
    assessmentByCandidate.set(assessment.candidateId, assessment);
  }
  if (assessmentByCandidate.size !== payload.retrieval.candidates.length) {
    throw new Error(
      `Combo candidate/assessment count mismatch in score linking: candidates=${payload.retrieval.candidates.length}, assessments=${assessmentByCandidate.size}.`,
    );
  }

  for (const cand of payload.retrieval.candidates) {
    const rev = assessmentByCandidate.get(cand.candidateId);
    if (!rev) {
      throw new Error(
        `Missing combo assessment for candidate ${cand.candidateId} in score linking.`,
      );
    }
    const refs = [
      ...cand.components.map((c) => ({ oracleId: c.oracleId, role: "component" as const })),
      ...cand.templateBindings.flatMap((b) =>
        b.matchedOracleIds.map((oracleId) => ({ oracleId, role: "participant" as const })),
      ),
    ];
    add("combo-candidate", cand.candidateId, refs, rev.verdict);
  }
  for (const route of payload.routes) {
    const refs = [
      ...route.components.map((oracleId) => ({ oracleId, role: "component" as const })),
      ...route.templateOracleIds.map((oracleId) => ({ oracleId, role: "participant" as const })),
    ];
    add("combo-route", route.routeId, refs, "candidate");
  }
  for (const rel of payload.mechanisms.relations) {
    const refs = [
      { oracleId: rel.from.oracleId, role: "from" as const },
      { oracleId: rel.to.oracleId, role: "to" as const },
      ...rel.objectOracleIds.map((oracleId) => ({ oracleId, role: "matched-object" as const })),
    ];
    add(
      rel.polarity === "anti-synergy" ? "anti-synergy" : "relation",
      rel.relationId,
      refs,
      rel.polarity === "anti-synergy" ? "contested" : "candidate",
    );
  }
  for (const chain of payload.mechanisms.chains) {
    add(
      "chain",
      chain.mechanismId,
      chain.oracleIds.map((oracleId) => ({ oracleId, role: "participant" })),
      "candidate",
    );
  }
  for (const loop of payload.mechanisms.candidateLoops) {
    add(
      "candidate-loop",
      loop.loopId,
      loop.oracleIds.map((oracleId) => ({ oracleId, role: "participant" })),
      "unresolved",
    );
  }
  for (const pkg of payload.discoveredEngines?.packages ?? []) {
    add(
      "discovered-engine",
      pkg.engineId,
      pkg.memberOracleIds.map((oracleId) => ({ oracleId, role: "participant" })),
      "candidate",
    );
  }

  return advancedCardScoreLinksV2Schema.parse({
    schemaVersion: "AdvancedCardScoreLinks@2",
    visibility: "internal",
    scorePackageHash: hash(basic.cardScores),
    entries,
  });
}

const handoffAssemblyInputSchema = z.strictObject({
  basic: basicAnalysisHandoffV7Schema,
  initialPlan: initialPlanCandidatesV2Schema,
  knownCombos: advancedAnalysisHandoffV4Schema.shape.knownCombos,
  mechanisms: mechanismsV2Schema,
});

/**
 * M2-HANDOFF@2.1.0: Cross-validate all three advanced branches against BasicAnalysisHandoff@7
 * (snapshot hash, Oracle domain membership independent of cardScores, combo 1-to-1 inventory and state machine,
 * mechanism relation uniqueness and SynergyBaseScorePolicy@1 bounds) before emitting AdvancedAnalysisHandoff@4.
 */
export function assembleAdvancedHandoffV2(
  raw: unknown,
  roleAware = false,
): AdvancedAnalysisHandoffV4 {
  const { basic, initialPlan, knownCombos, mechanisms } = (
    roleAware
      ? handoffAssemblyInputSchema.extend({ basic: basicAnalysisHandoffV9Schema })
      : handoffAssemblyInputSchema
  ).parse(raw);

  if (!basic.validation.validForAnalysis) {
    const details = basic.validation.errors.map((i) => `${i.code}: ${i.message}`).join("; ");
    throw new Error(
      `M2-HANDOFF rejected invalid deck construction handoff (${details || "validation.validForAnalysis=false"}).`,
    );
  }

  const snapshotOracleIds = getSnapshotOracleIds(basic);
  const assertInDeck = (oracleId: string, context: string) => {
    if (!snapshotOracleIds.has(oracleId)) {
      throw new Error(
        `M2-HANDOFF ${context} references Oracle ${oracleId} outside the pinned deck snapshot.`,
      );
    }
  };

  // 1. Initial plan domain check
  for (const phase of initialPlan.phases) {
    for (const ev of phase.evidence) assertInDeck(ev.oracleId, `initialPlan.phase(${phase.phase})`);
  }
  for (const path of initialPlan.paths) {
    for (const ev of path.evidence) assertInDeck(ev.oracleId, `initialPlan.path(${path.claimId})`);
    for (const id of path.keySlotOracleIds ?? [])
      assertInDeck(id, `initialPlan.path(${path.claimId}).keySlotOracleIds`);
  }
  if (initialPlan.mulliganGuide) {
    for (const ev of initialPlan.mulliganGuide.evidence)
      assertInDeck(ev.oracleId, "initialPlan.mulliganGuide");
  }
  for (let i = 0; i < (initialPlan.sequencingTips?.length ?? 0); i += 1) {
    for (const ev of initialPlan.sequencingTips![i].evidence)
      assertInDeck(ev.oracleId, `initialPlan.sequencingTips[${i}]`);
  }

  // 2. Known combos cross-branch integrity & state machine
  if (knownCombos.retrieval.deckSnapshotHash !== basic.snapshot.contentHash) {
    throw new Error(
      `M2-HANDOFF D-13 retrieval snapshot hash mismatch: basic=${basic.snapshot.contentHash}, retrieval=${knownCombos.retrieval.deckSnapshotHash}.`,
    );
  }
  const candidateIds = new Set<string>();
  for (const cand of knownCombos.retrieval.candidates) {
    if (cand.deckSnapshotHash !== basic.snapshot.contentHash) {
      throw new Error(`M2-HANDOFF combo candidate ${cand.candidateId} snapshot hash mismatch.`);
    }
    if (candidateIds.has(cand.candidateId)) {
      throw new Error(`M2-HANDOFF duplicate combo candidateId: ${cand.candidateId}.`);
    }
    candidateIds.add(cand.candidateId);
    for (const comp of cand.components)
      assertInDeck(comp.oracleId, `comboCandidate(${cand.candidateId}).components`);
    for (const tb of cand.templateBindings) {
      for (const id of tb.matchedOracleIds)
        assertInDeck(id, `comboCandidate(${cand.candidateId}).templateBindings`);
    }
  }

  const seenAssessments = new Set<string>();
  for (const assessment of knownCombos.assessments) {
    if (!candidateIds.has(assessment.candidateId)) {
      throw new Error(
        `M2-HANDOFF combo assessment references unknown candidateId: ${assessment.candidateId}.`,
      );
    }
    if (seenAssessments.has(assessment.candidateId)) {
      throw new Error(
        `M2-HANDOFF duplicate combo assessment for candidateId: ${assessment.candidateId}.`,
      );
    }
    seenAssessments.add(assessment.candidateId);

    if (assessment.verdict === "supported") {
      if (
        assessment.baseValue === null ||
        assessment.conditionalBaseValue !== assessment.baseValue ||
        assessment.gapSeverity !== "none"
      ) {
        throw new Error(
          `M2-HANDOFF invalid supported combo assessment invariants for ${assessment.candidateId}.`,
        );
      }
    } else if (assessment.verdict === "rejected") {
      if (
        assessment.baseValue !== null ||
        assessment.conditionalBaseValue !== null ||
        assessment.gapSeverity !== "blocking"
      ) {
        throw new Error(
          `M2-HANDOFF invalid rejected combo assessment invariants for ${assessment.candidateId}.`,
        );
      }
    } else {
      if (assessment.baseValue !== null || assessment.gapSeverity === "none") {
        throw new Error(
          `M2-HANDOFF invalid unresolved combo assessment invariants for ${assessment.candidateId}.`,
        );
      }
      if (assessment.gaps.length === 0 && assessment.gapSeverity !== "blocking") {
        throw new Error(
          `M2-HANDOFF unresolved combo assessment without gaps must be blocking: ${assessment.candidateId}.`,
        );
      }
    }
  }
  if (seenAssessments.size !== candidateIds.size) {
    throw new Error(
      `M2-HANDOFF combo candidate/assessment count mismatch: candidates=${candidateIds.size}, assessments=${seenAssessments.size}.`,
    );
  }

  const routeIds = new Set<string>();
  for (const route of knownCombos.routeGroups.routes) {
    if (routeIds.has(route.routeId)) {
      throw new Error(`M2-HANDOFF duplicate combo routeId: ${route.routeId}.`);
    }
    routeIds.add(route.routeId);
    if (route.candidateIds.length === 0) {
      throw new Error(`M2-HANDOFF combo route ${route.routeId} has no candidateIds.`);
    }
    for (const cid of route.candidateIds) {
      if (!candidateIds.has(cid)) {
        throw new Error(
          `M2-HANDOFF combo route ${route.routeId} references unknown candidateId ${cid}.`,
        );
      }
    }
    for (const id of route.components) assertInDeck(id, `comboRoute(${route.routeId}).components`);
    for (const id of route.templateOracleIds)
      assertInDeck(id, `comboRoute(${route.routeId}).templateOracleIds`);
  }
  for (const overlap of knownCombos.routeGroups.overlaps) {
    const [rA, rB] = overlap.routes;
    if (!routeIds.has(rA) || !routeIds.has(rB) || rA === rB) {
      throw new Error(`M2-HANDOFF invalid combo route overlap endpoints: [${rA}, ${rB}].`);
    }
    for (const id of overlap.sharedOracleIds)
      assertInDeck(id, `comboOverlap(${rA},${rB}).sharedOracleIds`);
  }

  // 3. Mechanisms domain, pair uniqueness, and SynergyBaseScorePolicy@1 bounds
  const enforceSynergyScores = mechanisms.scoringPolicyVersion === "SynergyBaseScorePolicy@1";
  const seenRelationPairs = new Set<string>();
  for (const rel of mechanisms.relations) {
    assertInDeck(rel.from.oracleId, `mechanism.relation(${rel.relationId}).from`);
    assertInDeck(rel.to.oracleId, `mechanism.relation(${rel.relationId}).to`);
    for (const id of rel.objectOracleIds)
      assertInDeck(id, `mechanism.relation(${rel.relationId}).objectOracleIds`);
    const pairKey = `${rel.family}|${rel.polarity}|${rel.from.oracleId}|${rel.to.oracleId}`;
    if (seenRelationPairs.has(pairKey)) {
      throw new Error(`M2-HANDOFF duplicate mechanism relation pair: ${pairKey}.`);
    }
    seenRelationPairs.add(pairKey);
    if (enforceSynergyScores) {
      if (rel.polarity === "synergy") {
        if (
          typeof rel.candidateScore !== "number" ||
          !(rel.candidateScore > 0 && rel.candidateScore <= 1)
        ) {
          throw new Error(
            `M2-HANDOFF synergy relation ${rel.relationId} missing valid (0, 1] candidateScore.`,
          );
        }
      } else {
        if (
          typeof rel.candidatePenalty !== "number" ||
          !(rel.candidatePenalty > 0 && rel.candidatePenalty <= 1)
        ) {
          throw new Error(
            `M2-HANDOFF anti-synergy relation ${rel.relationId} missing valid (0, 1] candidatePenalty.`,
          );
        }
      }
    }
  }
  for (const group of mechanisms.equivalenceGroups) {
    assertInDeck(group.to.oracleId, `mechanism.equivalenceGroup(${group.equivalenceKey}).to`);
    for (const id of group.memberOracleIds)
      assertInDeck(id, `mechanism.equivalenceGroup(${group.equivalenceKey})`);
  }
  for (const chain of mechanisms.chains) {
    for (const id of chain.oracleIds) assertInDeck(id, `mechanism.chain(${chain.mechanismId})`);
  }
  for (const loop of mechanisms.candidateLoops) {
    for (const id of loop.oracleIds) assertInDeck(id, `mechanism.candidateLoop(${loop.loopId})`);
  }
  for (const anchor of mechanisms.anchors ?? []) {
    assertInDeck(anchor.oracleId, `mechanism.anchor(${anchor.oracleId})`);
  }

  // 4. Deterministic 36-theme archetype classification (F1-a)
  const archetypeClassification = (roleAware ? classifyDeckArchetypeV3 : classifyDeckArchetypeV2)({
    basic,
    comboRoutes: knownCombos.routeGroups.routes,
  });
  for (const theme of archetypeClassification.topThemes) {
    for (const id of theme.supportingOracleIds) {
      assertInDeck(id, `archetypeClassification.theme(${theme.theme})`);
    }
  }

  const cardScoreLinks = linkAdvancedCardScoresV2(basic, {
    initialPlan,
    retrieval: knownCombos.retrieval,
    assessments: knownCombos.assessments,
    routes: knownCombos.routeGroups.routes,
    mechanisms,
  });

  return advancedAnalysisHandoffV4Schema.parse({
    schemaVersion: "AdvancedAnalysisHandoff@5",
    visibility: "internal",
    snapshotHash: basic.snapshot.contentHash,
    basicHandoffHash: hash(basic),
    initialPlan,
    knownCombos,
    mechanisms,
    archetypeClassification,
    ...(basic.cardScores ? { cardScores: basic.cardScores } : {}),
    ...(cardScoreLinks ? { cardScoreLinks } : {}),
  });
}

/**
 * Assemble `AdvancedAnalysisHandoff@4` in-memory or via the declarative V2 workflow registry.
 */
export function createAdvancedV2Registry(params: {
  roleAware?: boolean;
  comboAssessments?: (
    retrieval: ReturnType<typeof retrieveComboCandidatesV3>,
  ) => ComboAssessmentV2Input[];
  comboEvaluationMode?: "deterministic-spellbook-v1" | "legacy-external";
  spellbookMetadata?: SpellbookVariantMetadataSnapshot | null;
  initialPlanImporter?: (basic: BasicAnalysisHandoffV7) => unknown;
  initialPlanProvider?: {
    provider: ModelProvider;
    modelSnapshot: string;
    maximumOutputTokens?: number;
    timeoutMs?: number;
  };
  forgeCardsByOracle?: ReadonlyMap<string, ForgeCardIR>;
}) {
  if (!params.initialPlanImporter && !params.initialPlanProvider) {
    throw new Error(
      "createAdvancedV2Registry requires either initialPlanImporter or initialPlanProvider.",
    );
  }
  const registry = new NodeRegistry();
  const selectedBasicSchema = params.roleAware
    ? basicAnalysisHandoffV9Schema
    : basicAnalysisHandoffV7Schema;
  const basicContract = params.roleAware ? "BasicAnalysisHandoff@9" : "BasicAnalysisHandoff@7";
  const assemblySchema = params.roleAware
    ? handoffAssemblyInputSchema.extend({ basic: basicAnalysisHandoffV9Schema })
    : handoffAssemblyInputSchema;
  const inputSchema = z.strictObject({
    basic: selectedBasicSchema,
    comboSource: z.unknown(),
  });

  const basicOnlySchema = z.strictObject({ basic: selectedBasicSchema });
  const retrievalSchema = z.strictObject({ retrieval: d13RetrievalV3ResultSchema });

  registry.register(
    defineDeterministicNode({
      manifest: {
        nodeId: "M2-INPUT",
        version: params.roleAware ? "2.2.0" : M2_INPUT_V2_VERSION,
        kind: "deterministic",
        responsibility:
          "Validate BasicAnalysisHandoff@7 legality, Oracle coverage, cardScores authority, and ExternalComboSnapshot@2 integrity/alignment before branching.",
        inputSchema: "BasicAnalysisHandoff@7 + ExternalComboSnapshot@2",
        outputSchema: "ValidatedAdvancedV2@1",
        dependencies: [],
        cachePolicy: "basic-v7-hash + combo-source-hash",
        timeoutMs: 5_000,
        failurePolicy: "abort-workflow",
        owner: "advanced-analysis",
      },
      inputSchema,
      outputSchema: z.strictObject({ basic: selectedBasicSchema, comboSource: z.unknown() }),
      reads: { basic: basicContract, comboSource: "ExternalComboSnapshot@2" },
      writes: { basic: basicContract, comboSource: "ExternalComboSnapshot@2" },
      execute: (raw) => validateAdvancedInputsV2(raw, params.roleAware),
    }),
  );

  if (params.initialPlanProvider) {
    const providerOpts = params.initialPlanProvider;
    registry.register(
      defineSemanticNode({
        manifest: {
          ...S24_INITIAL_PLAN_V2_SEMANTIC_MANIFEST,
          timeoutMs: providerOpts.timeoutMs ?? S24_INITIAL_PLAN_V2_SEMANTIC_MANIFEST.timeoutMs,
        },
        inputSchema: basicOnlySchema,
        outputSchema: z.strictObject({ initialPlan: initialPlanCandidatesV2Schema }),
        reads: { basic: basicContract },
        writes: { initialPlan: "InitialPlanCandidates@2" },
        execute: async (raw) => {
          const { basic } = basicOnlySchema.parse(raw);
          const result = await executeS24WithModelProvider({
            basic,
            provider: providerOpts.provider,
            modelSnapshot: providerOpts.modelSnapshot,
            maximumOutputTokens: providerOpts.maximumOutputTokens,
            timeoutMs: providerOpts.timeoutMs,
          });
          return { initialPlan: result.initialPlan };
        },
      }),
    );
  } else {
    const importer = params.initialPlanImporter!;
    registry.register(
      defineDeterministicNode({
        manifest: {
          nodeId: "S-24",
          version: S24_INITIAL_PLAN_V2_VERSION,
          kind: "deterministic",
          responsibility:
            "Assemble structured InitialPlanCandidates@2 with optional turn/mana/slot/mulligan/sequencing hints.",
          inputSchema: "BasicAnalysisHandoff@7",
          outputSchema: "InitialPlanCandidates@2",
          dependencies: ["M2-INPUT"],
          cachePolicy: "basic-v7-hash",
          timeoutMs: 5_000,
          failurePolicy: "abort-workflow",
          owner: "initial-plan",
        },
        inputSchema: basicOnlySchema,
        outputSchema: z.strictObject({ initialPlan: initialPlanCandidatesV2Schema }),
        reads: { basic: basicContract },
        writes: { initialPlan: "InitialPlanCandidates@2" },
        execute: (raw) => {
          const { basic } = basicOnlySchema.parse(raw);
          return { initialPlan: assembleInitialPlanV2(basic, importer(basic)) };
        },
      }),
    );
  }

  registry.register(
    defineDeterministicNode({
      manifest: {
        nodeId: "D-13",
        version: D13_RETRIEVAL_V3_VERSION,
        kind: "deterministic",
        responsibility: "Retrieve exact and template-bound known combos from pinned source.",
        inputSchema: "BasicAnalysisHandoff@7 + ExternalComboSnapshot@2",
        outputSchema: "D13ComboRetrievalV3@1",
        dependencies: ["M2-INPUT"],
        cachePolicy: "basic-v7-hash + combo-source-hash",
        timeoutMs: 5_000,
        failurePolicy: "abort-workflow",
        owner: "combos",
      },
      inputSchema,
      outputSchema: retrievalSchema,
      reads: { basic: basicContract, comboSource: "ExternalComboSnapshot@2" },
      writes: { retrieval: "D13ComboRetrievalV3@1" },
      execute: (raw) => {
        const { basic, comboSource } = inputSchema.parse(raw);
        return {
          retrieval: retrieveComboCandidatesV3(basic.snapshot, basic.cardFacts, comboSource),
        };
      },
    }),
  );

  registry.register(
    defineDeterministicNode({
      manifest: {
        nodeId: "S-23",
        version: S23_COMBO_ASSESSMENT_V2_VERSION,
        kind: "deterministic",
        responsibility:
          "Value combo assessments with 1-to-1 D-13 inventory enforcement, strict blocking gap classification, and template-aware structural route grouping.",
        inputSchema: "D13ComboRetrievalV3@1",
        outputSchema: "KnownCombosV2@1",
        dependencies: ["D-13"],
        cachePolicy: "retrieval-v3-hash",
        timeoutMs: 5_000,
        failurePolicy: "abort-workflow",
        owner: "combos",
      },
      inputSchema: retrievalSchema,
      outputSchema: z.strictObject({
        knownCombos: advancedAnalysisHandoffV4Schema.shape.knownCombos,
      }),
      reads: { retrieval: "D13ComboRetrievalV3@1" },
      writes: { knownCombos: "KnownCombosV2@1" },
      execute: (raw) => {
        const { retrieval } = retrievalSchema.parse(raw);
        const useDeterministic =
          params.comboEvaluationMode === "deterministic-spellbook-v1" ||
          (params.comboEvaluationMode !== "legacy-external" &&
            params.spellbookMetadata !== undefined);
        if (useDeterministic && !params.comboAssessments) {
          return {
            knownCombos: evaluateCombosDeterministicallyV3(retrieval, params.spellbookMetadata),
          };
        }
        if (retrieval.candidates.length > 0 && !params.comboAssessments) {
          throw new Error(
            `Missing combo assessments provider for ${retrieval.candidates.length} retrieved D-13 candidate(s).`,
          );
        }
        const rawAssessments =
          retrieval.candidates.length > 0 && params.comboAssessments
            ? params.comboAssessments(retrieval)
            : [];
        return {
          knownCombos: assessComboCandidatesV2(retrieval, rawAssessments),
        };
      },
    }),
  );

  registry.register(
    defineDeterministicNode({
      manifest: {
        nodeId: "S-21",
        version: MECHANISM_ENGINE_V2_VERSION,
        kind: "deterministic",
        responsibility:
          "Run zero-LLM inverted-index synergy, anti-synergy, equivalence folding, and candidate-loop discovery.",
        inputSchema: "BasicAnalysisHandoff@7",
        outputSchema: "MechanismsV2@1",
        dependencies: ["M2-INPUT"],
        cachePolicy: "basic-v7-hash",
        timeoutMs: 10_000,
        failurePolicy: "abort-workflow",
        owner: "synergy",
      },
      inputSchema: basicOnlySchema,
      outputSchema: z.strictObject({ mechanisms: mechanismsV2Schema }),
      reads: { basic: basicContract },
      writes: { mechanisms: "MechanismsV2@1" },
      execute: (raw) => {
        const { basic } = basicOnlySchema.parse(raw);
        return {
          mechanisms: buildMechanismsV2(basic, { forgeCardsByOracle: params.forgeCardsByOracle }),
        };
      },
    }),
  );

  registry.register(
    defineDeterministicNode({
      manifest: {
        nodeId: "M2-HANDOFF",
        version: params.roleAware ? "2.2.0" : M2_HANDOFF_V2_VERSION,
        kind: "deterministic",
        responsibility:
          "Cross-validate all advanced branches and assemble internal AdvancedAnalysisHandoff@4 with card score links.",
        inputSchema: "Module2V2Branches",
        outputSchema: "AdvancedAnalysisHandoff@4",
        dependencies: ["S-24", "S-23", "S-21"],
        cachePolicy: "all-branch-hashes",
        timeoutMs: 5_000,
        failurePolicy: "abort-workflow",
        owner: "advanced-analysis",
      },
      inputSchema: assemblySchema,
      outputSchema: z.strictObject({ advancedHandoff: advancedAnalysisHandoffV4Schema }),
      reads: {
        basic: basicContract,
        initialPlan: "InitialPlanCandidates@2",
        knownCombos: "KnownCombosV2@1",
        mechanisms: "MechanismsV2@1",
      },
      writes: { advancedHandoff: "AdvancedAnalysisHandoff@4" },
      execute: (raw) => ({ advancedHandoff: assembleAdvancedHandoffV2(raw, params.roleAware) }),
    }),
  );

  return registry;
}

const handoffAssemblyV6InputSchema = handoffAssemblyInputSchema.extend({
  discoveredEngines: s25EngineDiscoveryResultSchema,
});

/**
 * M2-HANDOFF@2.3.0: Cross-validate S-24, D-13->S-23, S-21, and S-25 against the pinned snapshot
 * before emitting `AdvancedAnalysisHandoff@6`.
 */
export function assembleAdvancedHandoffV6(
  raw: unknown,
  roleAware = false,
): AdvancedAnalysisHandoffV6 {
  const schema = roleAware
    ? handoffAssemblyV6InputSchema.extend({ basic: basicAnalysisHandoffV9Schema })
    : handoffAssemblyV6InputSchema;
  const { basic, initialPlan, knownCombos, mechanisms, discoveredEngines } = schema.parse(raw);

  // Reuse full V2 cross-branch validation for S-24 / D-13->S-23 / S-21
  const baseHandoff = assembleAdvancedHandoffV2(
    { basic, initialPlan, knownCombos, mechanisms },
    roleAware,
  );
  const verifiedDiscovery = verifyS25DiscoveryResultIntegrity(
    basic,
    mechanisms,
    knownCombos,
    discoveredEngines,
  );

  const cardScoreLinks = linkAdvancedCardScoresV2(basic, {
    initialPlan,
    retrieval: knownCombos.retrieval,
    assessments: knownCombos.assessments,
    routes: knownCombos.routeGroups.routes,
    mechanisms,
    discoveredEngines: verifiedDiscovery,
  });

  return advancedAnalysisHandoffV6Schema.parse({
    ...baseHandoff,
    schemaVersion: "AdvancedAnalysisHandoff@6",
    discoveredEngines: verifiedDiscovery,
    ...(cardScoreLinks ? { cardScoreLinks } : {}),
  });
}

/**
 * Registry for `ADVANCED_WORKFLOW_V4@4.0.0` (Basic@7) and `ADVANCED_WORKFLOW_V5@5.0.0` (Basic@9)
 * including bounded parallel S-25@1.0.0 engine discovery and `AdvancedAnalysisHandoff@6`.
 */
export function createAdvancedV4Registry(params: {
  roleAware?: boolean;
  comboAssessments?: (
    retrieval: ReturnType<typeof retrieveComboCandidatesV3>,
  ) => ComboAssessmentV2Input[];
  comboEvaluationMode?: "deterministic-spellbook-v1" | "legacy-external";
  spellbookMetadata?: SpellbookVariantMetadataSnapshot | null;
  initialPlanImporter?: (basic: BasicAnalysisHandoffV7) => unknown;
  initialPlanProvider?: {
    provider: ModelProvider;
    modelSnapshot: string;
    maximumOutputTokens?: number;
    timeoutMs?: number;
  };
  engineDiscoveryImporter?: (input: {
    basic: BasicAnalysisHandoffV7;
    mechanisms: z.infer<typeof mechanismsV2Schema>;
    knownCombos: AdvancedAnalysisHandoffV4["knownCombos"];
  }) => unknown;
  engineDiscoveryProvider?: {
    provider: ModelProvider;
    modelSnapshot: string;
    maximumOutputTokens?: number;
    timeoutMs?: number;
  };
  forgeCardsByOracle?: ReadonlyMap<string, ForgeCardIR>;
}) {
  if (!params.initialPlanImporter && !params.initialPlanProvider) {
    throw new Error(
      "createAdvancedV4Registry requires either initialPlanImporter or initialPlanProvider.",
    );
  }
  if (!params.engineDiscoveryImporter && !params.engineDiscoveryProvider) {
    throw new Error(
      "createAdvancedV4Registry requires either engineDiscoveryImporter or engineDiscoveryProvider.",
    );
  }

  const registry = new NodeRegistry();
  const selectedBasicSchema = params.roleAware
    ? basicAnalysisHandoffV9Schema
    : basicAnalysisHandoffV7Schema;
  const basicContract = params.roleAware ? "BasicAnalysisHandoff@9" : "BasicAnalysisHandoff@7";
  const inputSchema = z.strictObject({ basic: selectedBasicSchema, comboSource: z.unknown() });
  const basicOnlySchema = z.strictObject({ basic: selectedBasicSchema });
  const retrievalSchema = z.strictObject({ retrieval: d13RetrievalV3ResultSchema });

  registry.register(
    defineDeterministicNode({
      manifest: {
        nodeId: "M2-INPUT",
        version: M2_INPUT_V4_VERSION,
        kind: "deterministic",
        responsibility:
          "Validate BasicAnalysisHandoff legality, Oracle coverage, cardScores authority, and ExternalComboSnapshot@2 alignment before Phase 2 branching.",
        inputSchema: `${basicContract} + ExternalComboSnapshot@2`,
        outputSchema: "ValidatedAdvancedV4@1",
        dependencies: [],
        cachePolicy: "basic-handoff-hash + combo-source-hash",
        timeoutMs: 5_000,
        failurePolicy: "abort-workflow",
        owner: "advanced-analysis",
      },
      inputSchema,
      outputSchema: z.strictObject({ basic: selectedBasicSchema, comboSource: z.unknown() }),
      reads: { basic: basicContract, comboSource: "ExternalComboSnapshot@2" },
      writes: { basic: basicContract, comboSource: "ExternalComboSnapshot@2" },
      execute: (raw) => validateAdvancedInputsV2(raw, params.roleAware),
    }),
  );

  if (params.initialPlanProvider) {
    const providerOpts = params.initialPlanProvider;
    registry.register(
      defineSemanticNode({
        manifest: {
          ...S24_INITIAL_PLAN_V2_SEMANTIC_MANIFEST,
          timeoutMs: providerOpts.timeoutMs ?? S24_INITIAL_PLAN_V2_SEMANTIC_MANIFEST.timeoutMs,
        },
        inputSchema: basicOnlySchema,
        outputSchema: z.strictObject({ initialPlan: initialPlanCandidatesV2Schema }),
        reads: { basic: basicContract },
        writes: { initialPlan: "InitialPlanCandidates@2" },
        execute: async (raw) => {
          const { basic } = basicOnlySchema.parse(raw);
          const result = await executeS24WithModelProvider({
            basic,
            provider: providerOpts.provider,
            modelSnapshot: providerOpts.modelSnapshot,
            maximumOutputTokens: providerOpts.maximumOutputTokens,
            timeoutMs: providerOpts.timeoutMs,
          });
          return { initialPlan: result.initialPlan };
        },
      }),
    );
  } else {
    const importer = params.initialPlanImporter!;
    registry.register(
      defineDeterministicNode({
        manifest: {
          nodeId: "S-24",
          version: S24_INITIAL_PLAN_V2_VERSION,
          kind: "deterministic",
          responsibility:
            "Assemble structured InitialPlanCandidates@2 with optional turn/mana/slot/mulligan/sequencing hints.",
          inputSchema: basicContract,
          outputSchema: "InitialPlanCandidates@2",
          dependencies: ["M2-INPUT"],
          cachePolicy: "basic-handoff-hash",
          timeoutMs: 5_000,
          failurePolicy: "abort-workflow",
          owner: "initial-plan",
        },
        inputSchema: basicOnlySchema,
        outputSchema: z.strictObject({ initialPlan: initialPlanCandidatesV2Schema }),
        reads: { basic: basicContract },
        writes: { initialPlan: "InitialPlanCandidates@2" },
        execute: (raw) => {
          const { basic } = basicOnlySchema.parse(raw);
          return { initialPlan: assembleInitialPlanV2(basic, importer(basic)) };
        },
      }),
    );
  }

  registry.register(
    defineDeterministicNode({
      manifest: {
        nodeId: "D-13",
        version: D13_RETRIEVAL_V3_VERSION,
        kind: "deterministic",
        responsibility: "Retrieve exact and template-bound known combos from pinned source.",
        inputSchema: `${basicContract} + ExternalComboSnapshot@2`,
        outputSchema: "D13ComboRetrievalV3@1",
        dependencies: ["M2-INPUT"],
        cachePolicy: "basic-handoff-hash + combo-source-hash",
        timeoutMs: 5_000,
        failurePolicy: "abort-workflow",
        owner: "combos",
      },
      inputSchema,
      outputSchema: retrievalSchema,
      reads: { basic: basicContract, comboSource: "ExternalComboSnapshot@2" },
      writes: { retrieval: "D13ComboRetrievalV3@1" },
      execute: (raw) => {
        const { basic, comboSource } = inputSchema.parse(raw);
        return {
          retrieval: retrieveComboCandidatesV3(basic.snapshot, basic.cardFacts, comboSource),
        };
      },
    }),
  );

  registry.register(
    defineDeterministicNode({
      manifest: {
        nodeId: "S-23",
        version: S23_COMBO_ASSESSMENT_V2_VERSION,
        kind: "deterministic",
        responsibility:
          "Value combo assessments deterministically with 1-to-1 D-13 inventory enforcement and structural route grouping.",
        inputSchema: "D13ComboRetrievalV3@1",
        outputSchema: "KnownCombosV2@1",
        dependencies: ["D-13"],
        cachePolicy: "retrieval-v3-hash",
        timeoutMs: 5_000,
        failurePolicy: "abort-workflow",
        owner: "combos",
      },
      inputSchema: retrievalSchema,
      outputSchema: z.strictObject({
        knownCombos: advancedAnalysisHandoffV4Schema.shape.knownCombos,
      }),
      reads: { retrieval: "D13ComboRetrievalV3@1" },
      writes: { knownCombos: "KnownCombosV2@1" },
      execute: (raw) => {
        const { retrieval } = retrievalSchema.parse(raw);
        const useDeterministic =
          params.comboEvaluationMode === "deterministic-spellbook-v1" ||
          (params.comboEvaluationMode !== "legacy-external" &&
            params.spellbookMetadata !== undefined);
        if (useDeterministic && !params.comboAssessments) {
          return {
            knownCombos: evaluateCombosDeterministicallyV3(retrieval, params.spellbookMetadata),
          };
        }
        if (retrieval.candidates.length > 0 && !params.comboAssessments) {
          throw new Error(
            `Missing combo assessments provider for ${retrieval.candidates.length} retrieved D-13 candidate(s).`,
          );
        }
        const rawAssessments =
          retrieval.candidates.length > 0 && params.comboAssessments
            ? params.comboAssessments(retrieval)
            : [];
        return { knownCombos: assessComboCandidatesV2(retrieval, rawAssessments) };
      },
    }),
  );

  registry.register(
    defineDeterministicNode({
      manifest: {
        nodeId: "S-21",
        version: MECHANISM_ENGINE_V2_VERSION,
        kind: "deterministic",
        responsibility:
          "Run zero-LLM inverted-index synergy, anti-synergy, equivalence folding, and candidate-loop discovery.",
        inputSchema: basicContract,
        outputSchema: "MechanismsV2@1",
        dependencies: ["M2-INPUT"],
        cachePolicy: "basic-handoff-hash",
        timeoutMs: 10_000,
        failurePolicy: "abort-workflow",
        owner: "synergy",
      },
      inputSchema: basicOnlySchema,
      outputSchema: z.strictObject({ mechanisms: mechanismsV2Schema }),
      reads: { basic: basicContract },
      writes: { mechanisms: "MechanismsV2@1" },
      execute: (raw) => {
        const { basic } = basicOnlySchema.parse(raw);
        return {
          mechanisms: buildMechanismsV2(basic, { forgeCardsByOracle: params.forgeCardsByOracle }),
        };
      },
    }),
  );

  const s25InputSchema = z.strictObject({
    basic: selectedBasicSchema,
    mechanisms: mechanismsV2Schema,
    knownCombos: advancedAnalysisHandoffV4Schema.shape.knownCombos,
  });
  const s25OutputSchema = z.strictObject({
    discoveredEngines: s25EngineDiscoveryResultSchema,
  });

  if (params.engineDiscoveryProvider) {
    const providerOpts = params.engineDiscoveryProvider;
    registry.register(
      defineSemanticNode({
        manifest: {
          ...S25_ENGINE_DISCOVERY_V1_SEMANTIC_MANIFEST,
          timeoutMs: providerOpts.timeoutMs ?? S25_ENGINE_DISCOVERY_V1_SEMANTIC_MANIFEST.timeoutMs,
        },
        inputSchema: s25InputSchema,
        outputSchema: s25OutputSchema,
        reads: {
          basic: basicContract,
          mechanisms: "MechanismsV2@1",
          knownCombos: "KnownCombosV2@1",
        },
        writes: { discoveredEngines: "S25EngineDiscoveryResult@1" },
        execute: async (raw) => {
          const { basic, mechanisms, knownCombos } = s25InputSchema.parse(raw);
          const result = await executeS25WithModelProvider({
            basic,
            mechanisms,
            knownCombos,
            provider: providerOpts.provider,
            modelSnapshot: providerOpts.modelSnapshot,
            maximumOutputTokens: providerOpts.maximumOutputTokens,
            timeoutMs: providerOpts.timeoutMs,
          });
          return { discoveredEngines: result.discovery };
        },
      }),
    );
  } else {
    const importer = params.engineDiscoveryImporter!;
    registry.register(
      defineDeterministicNode({
        manifest: S25_ENGINE_DISCOVERY_V1_IMPORT_MANIFEST,
        inputSchema: s25InputSchema,
        outputSchema: s25OutputSchema,
        reads: {
          basic: basicContract,
          mechanisms: "MechanismsV2@1",
          knownCombos: "KnownCombosV2@1",
        },
        writes: { discoveredEngines: "S25EngineDiscoveryResult@1" },
        execute: (raw) => {
          const { basic, mechanisms, knownCombos } = s25InputSchema.parse(raw);
          // Strip cardScores before passing to importer to enforce zero card-score bias at runtime
          const scoreFreeBasic = { ...basic } as typeof basic;
          delete (scoreFreeBasic as Record<string, unknown>).cardScores;
          const imported = importer({ basic: scoreFreeBasic, mechanisms, knownCombos });
          return {
            discoveredEngines: verifyS25DiscoveryResultIntegrity(
              basic,
              mechanisms,
              knownCombos,
              imported,
            ),
          };
        },
      }),
    );
  }

  const assemblyV6Schema = params.roleAware
    ? handoffAssemblyV6InputSchema.extend({ basic: basicAnalysisHandoffV9Schema })
    : handoffAssemblyV6InputSchema;

  registry.register(
    defineDeterministicNode({
      manifest: {
        nodeId: "M2-HANDOFF",
        version: M2_HANDOFF_V4_VERSION,
        kind: "deterministic",
        responsibility:
          "Cross-validate S-24, D-13->S-23, S-21, and S-25 and assemble internal AdvancedAnalysisHandoff@6 with post-discovery card score links.",
        inputSchema: "Module2V4Branches",
        outputSchema: "AdvancedAnalysisHandoff@6",
        dependencies: ["S-24", "S-25"],
        cachePolicy: "all-branch-hashes + s25-result-hash",
        timeoutMs: 5_000,
        failurePolicy: "abort-workflow",
        owner: "advanced-analysis",
      },
      inputSchema: assemblyV6Schema,
      outputSchema: z.strictObject({ advancedHandoff: advancedAnalysisHandoffV6Schema }),
      reads: {
        basic: basicContract,
        initialPlan: "InitialPlanCandidates@2",
        knownCombos: "KnownCombosV2@1",
        mechanisms: "MechanismsV2@1",
        discoveredEngines: "S25EngineDiscoveryResult@1",
      },
      writes: { advancedHandoff: "AdvancedAnalysisHandoff@6" },
      execute: (raw) => ({ advancedHandoff: assembleAdvancedHandoffV6(raw, params.roleAware) }),
    }),
  );

  return registry;
}

/** Unified Phase 1 (Basic@9) + Phase 2 (S-25 Engine Discovery) Module 2 workflow definition. */
export const CURRENT_PHASE2_ADVANCED_WORKFLOW: WorkflowDefinition = ADVANCED_WORKFLOW_V5;
