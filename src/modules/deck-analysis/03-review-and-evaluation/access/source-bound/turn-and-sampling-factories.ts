import { createBoundTutorExecutorV2 } from "../access-window";
import { z } from "zod";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { solveSourceBoundDecision } from "@/lib/analysis-feasibility/finite-decision";
import { validateWindowCostExpressions } from "../../kernel/plan-window-state";
import { createBoundManaExecutor } from "../mana-window";
import { evaluateSeededPolicy, type PolicyModelNode } from "../../kernel/seeded-policy-evaluation";
import { compileResourceAccessGrantProgram } from "../resource-permission-window";
import {
  id,
  type Basic,
  type Input,
  type PermissionProgram,
  type TutorProgram,
  type PermanentTutorContext,
  type ManaProgram,
  SOURCE_OBSERVED_POLICY,
  SOURCE_PERMISSION_OBSERVED_POLICY,
  fail,
  unique,
  turnInputSchema,
  permissionTurnInputSchema,
  sourceSamplingSchema,
  SOURCE_SUPPORT_OBSERVED_POLICY,
  type BoundTurnSupport,
  SOURCE_TUTOR_OBSERVED_POLICY,
  SOURCE_TUTOR_SUPPORT_OBSERVED_POLICY,
  SOURCE_PERMANENT_TUTOR_OBSERVED_POLICY,
  SOURCE_STARTING_FRAME_OBSERVED_POLICY,
  SOURCE_STARTING_FRAME_V2_OBSERVED_POLICY,
  SOURCE_PHYSICAL_RECOVERY_OBSERVED_POLICY,
  SOURCE_PHYSICAL_SUPPORT_OBSERVED_POLICY,
  SOURCE_COMPONENT_OBSERVED_POLICY,
  SOURCE_COMPONENT_SUPPORT_OBSERVED_POLICY,
  SOURCE_COMPONENT_TUTOR_V2_OBSERVED_POLICY,
  SOURCE_DYNAMIC_TUTOR_OBSERVED_POLICY,
  SOURCE_RANKED_DYNAMIC_TUTOR_OBSERVED_POLICY,
  SOURCE_DEMANDED_DYNAMIC_TUTOR_OBSERVED_POLICY,
  SOURCE_ADDITIONAL_TUTOR_OBSERVED_POLICY,
  SOURCE_SELECTION_OBSERVED_POLICY,
  SOURCE_MODAL_SELECTION_OBSERVED_POLICY,
  SOURCE_SCHEDULED_DRAW_OBSERVED_POLICY,
  SOURCE_ATTACHMENT_DRAW_OBSERVED_POLICY,
  SOURCE_EQUIPMENT_PROTECTION_OBSERVED_POLICY,
  SOURCE_TOP_SELECTION_OBSERVED_POLICY,
} from "./contracts-and-policies";
import { compileSourceBoundAccess, compileAccess } from "./access-compiler";

export function compileSourceBoundTurnAccess(
  basic: Basic,
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
) {
  const parsed = turnInputSchema.parse(raw);
  return compileTurnAccess(basic, parsed, rules, false);
}

export function compileSourceBoundTurnAccessV2(
  basic: Basic,
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
) {
  const parsed = turnInputSchema
    .extend({ schemaVersion: z.literal("SourceBoundTurnAccessModel@2") })
    .parse(raw);
  return compileTurnAccess(basic, parsed, rules, true);
}

export function compileTurnAccess(
  basic: Basic,
  parsed: Omit<z.infer<typeof turnInputSchema>, "schemaVersion">,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
  resourceEquivalence: boolean,
) {
  const prepared = prepareTurnAccess(basic, parsed, rules, resourceEquivalence);
  return compileAccess(basic, prepared.input, prepared.turn);
}

export function prepareTurnAccess(
  basic: Basic,
  parsed: Omit<z.infer<typeof turnInputSchema>, "schemaVersion">,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
  resourceEquivalence: boolean,
  permanentTutorSources?: Array<{ oracleId: string; definitionId: string }>,
  componentSources?: Array<{ oracleId: string; faceIndex: number }>,
) {
  if (
    Object.values(parsed.state.mana).some((amount) => amount !== 0) ||
    parsed.state.phase !== "main" ||
    parsed.state.battlefield.length ||
    parsed.state.hand.length + parsed.naturalDraws > 7
  )
    fail("Invalid initial turn resources or opening hand");
  unique(
    parsed.manaSources.map((source) => source.physicalId),
    "mana source identities",
  );
  const executor = createBoundManaExecutor({
      basic,
      ...rules,
      ...(permanentTutorSources ? { permanentTutorSources } : {}),
      ...(componentSources ? { componentSources } : {}),
    }),
    manaPrograms = new Map<string, ManaProgram>();
  for (const source of [...parsed.manaSources].sort((a, b) =>
    a.physicalId.localeCompare(b.physicalId),
  )) {
    const physical = parsed.state.cards.find((card) => card.physicalId === source.physicalId);
    if (!physical) fail("Unknown physical mana source");
    const compiled = executor.compile({ oracleId: physical.oracleId, faceIndex: source.faceIndex });
    if (!compiled.supported) fail("Unsupported mana source program: " + compiled.reason);
    manaPrograms.set(source.physicalId, compiled.program);
  }
  const eventCosts = new Map(parsed.events.map((event) => [event.eventId, event.manaCosts]));
  for (const costs of eventCosts.values())
    if (!validateWindowCostExpressions(costs).supported) fail("Unsupported event payment cost");
  const { manaSources: _sources, turnWindow, ...base } = parsed;
  const input: Input = {
    ...base,
    schemaVersion: "SourceBoundAccessModel@1",
    events: base.events.map(({ manaCosts: _costs, ...event }) => event),
  };
  Object.assign(input.state, {
    turn: 0,
    landsPlayedThisTurn: 0,
    permanents: {},
    drawRule: turnWindow.drawRule,
  });
  return {
    input,
    turn: {
      executor,
      byTurn: turnWindow.byTurn,
      drawRule: turnWindow.drawRule,
      manaPrograms,
      eventCosts,
      ...(resourceEquivalence ? { resourceEquivalence: true as const } : {}),
    },
  };
}

export function prepareKernelFactory(
  basic: Basic,
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
  onCompilerSpend?: () => void,
) {
  const parsed = turnInputSchema
    .extend({ schemaVersion: z.literal("SourceBoundTurnAccessModel@2") })
    .parse(raw);
  const names = new Set<string>();
  for (const source of parsed.manaSources) {
    const physical = parsed.state.cards.find((card) => card.physicalId === source.physicalId);
    const face = basic.cardFacts
      .find((card) => card.oracleId === physical?.oracleId)
      ?.faces.find((face) => face.faceIndex === source.faceIndex);
    if (face?.supertypes.includes("Legendary")) {
      if (names.has(face.name))
        fail("Duplicate legendary sources require a legend-rule transition outside this kernel");
      names.add(face.name);
    }
  }
  const prepared = prepareTurnAccess(basic, parsed, rules, true),
    policyHash = hash(SOURCE_OBSERVED_POLICY);
  return () => {
    const compiled = compileAccess(
      basic,
      structuredClone(prepared.input),
      { ...prepared.turn, onCompilerSpend },
      true,
    );
    return {
      modelHash: compiled.graph.compilerInputHash,
      policyHash,
      root: compiled.graph.root,
      routeIds: compiled.graph.routeIds,
      objectiveRouteIds: compiled.graph.objectiveRouteIds,
      programHashes: compiled.graph.programHashes,
      getNode: (id: string): PolicyModelNode => compiled.getNode(id),
      selectAction: compiled.policyAction,
      statistics: compiled.getCompilerStatistics,
    };
  };
}

export const createSourceBoundTurnAccessKernelFactory = prepareKernelFactory;

export function createSourceBoundTurnAccessPermissionKernelFactory(
  basic: Basic,
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
  onCompilerSpend?: () => void,
) {
  return createPermissionKernelFactory(basic, raw, rules, onCompilerSpend);
}

export function createPermissionKernelFactory(
  basic: Basic,
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
  onCompilerSpend?: () => void,
  support?: BoundTurnSupport,
  tutorSources?: Map<string, TutorProgram>,
  tutorVersion?: 2 | 3,
  tutorExecutor?: ReturnType<typeof createBoundTutorExecutorV2>,
  permanentTutors?: PermanentTutorContext,
) {
  basic = structuredClone(basic);
  rules = { ...rules, reference: structuredClone(rules.reference) };
  if (rules.sourcePolicy !== "BoundManaSourcePolicy@3")
    fail("Permission turn model requires explicit BoundManaSourcePolicy@3");
  const { permissionSources: selected, ...parsed } = permissionTurnInputSchema.parse(raw);
  unique(
    selected.map((source) => source.physicalId),
    "permission source physical identities",
  );
  const prepared = prepareTurnAccess(
      basic,
      parsed,
      rules,
      false,
      permanentTutors?.refs,
      permanentTutors?.startingFrames?.components?.refs,
    ),
    permissionSources = new Map<string, PermissionProgram>();
  const legendaryNames = new Set<string>();
  for (const source of parsed.manaSources) {
    const physical = parsed.state.cards.find((card) => card.physicalId === source.physicalId)!;
    const face = basic.cardFacts
      .find((card) => card.oracleId === physical.oracleId)!
      .faces.find((face) => face.faceIndex === source.faceIndex)!;
    if (face.supertypes.includes("Legendary")) {
      if (legendaryNames.has(face.name))
        fail("Duplicate legendary sources require a legend-rule transition outside this kernel");
      legendaryNames.add(face.name);
    }
  }
  for (const source of selected) {
    const object = parsed.state.cards.find((card) => card.physicalId === source.physicalId);
    if (!object) fail("Unknown permission turn source identity");
    const compiled = compileResourceAccessGrantProgram(basic, {
      oracleId: object.oracleId,
      definitionId: source.definitionId,
      locator: source.locator,
    });
    if (!compiled.supported) fail("Unsupported permission turn source program: " + compiled.reason);
    if (
      compiled.program.sourceOwner !== "you" ||
      compiled.program.permissionDeadline === "during-resolution"
    )
      fail("Permission source requires an unsupported owner or timing model");
    permissionSources.set(source.physicalId, compiled.program);
  }
  Object.assign(prepared.input.state, {
    ...(permanentTutors?.startingFrames?.components?.dynamic?.equipmentProtection
      ? { protectionAttachments: {}, protectionPreparationHistory: [] }
      : {}),
    permissionWindows: [],
    permissionUseCounts: {},
    ...(permanentTutors?.startingFrames?.components?.dynamic
      ? { tutorContinuousEffects: [], dynamicEntryReceipts: {} }
      : {}),
    ...(permanentTutors
      ? {
          commanderCasts: Object.fromEntries(
            parsed.state.cards
              .filter(
                (card) =>
                  basic.cardFacts.find((fact) => fact.oracleId === card.oracleId)!.zone ===
                  "command",
              )
              .map((card) => [card.physicalId, 0]),
          ),
        }
      : {}),
  });
  return () => {
    const compiled = compileAccess(
      basic,
      structuredClone(prepared.input),
      {
        ...prepared.turn,
        permissionSources,
        rules,
        onCompilerSpend,
        ...(support ? { support } : {}),
        ...(tutorSources
          ? {
              tutorSources,
              ...(tutorVersion ? { tutorVersion } : {}),
              ...(tutorExecutor ? { tutorExecutor } : {}),
              ...(permanentTutors ? { permanentTutors } : {}),
            }
          : {}),
      },
      true,
    );
    return {
      modelHash: compiled.graph.compilerInputHash,
      policyHash: hash(
        permanentTutors?.startingFrames?.components?.dynamic?.topSelection
          ? SOURCE_TOP_SELECTION_OBSERVED_POLICY
          : permanentTutors?.startingFrames?.components?.dynamic?.equipmentProtection
            ? SOURCE_EQUIPMENT_PROTECTION_OBSERVED_POLICY
            : permanentTutors?.startingFrames?.components?.dynamic?.attachmentDraw
              ? SOURCE_ATTACHMENT_DRAW_OBSERVED_POLICY
              : permanentTutors?.startingFrames?.components?.dynamic?.scheduledDraw
                ? SOURCE_SCHEDULED_DRAW_OBSERVED_POLICY
                : permanentTutors?.startingFrames?.components?.dynamic?.selectionAccess?.modal
                  ? SOURCE_MODAL_SELECTION_OBSERVED_POLICY
                  : permanentTutors?.startingFrames?.components?.dynamic?.selectionAccess
                    ? SOURCE_SELECTION_OBSERVED_POLICY
                    : permanentTutors?.startingFrames?.components?.dynamic?.additionalTutors
                      ? SOURCE_ADDITIONAL_TUTOR_OBSERVED_POLICY
                      : permanentTutors?.startingFrames?.components?.dynamic?.policyEvaluation ===
                          "sampled-chance-demand@1"
                        ? SOURCE_DEMANDED_DYNAMIC_TUTOR_OBSERVED_POLICY
                        : permanentTutors?.startingFrames?.components?.dynamic?.policyEvaluation
                          ? SOURCE_RANKED_DYNAMIC_TUTOR_OBSERVED_POLICY
                          : permanentTutors?.startingFrames?.components?.dynamic
                            ? SOURCE_DYNAMIC_TUTOR_OBSERVED_POLICY
                            : permanentTutors?.policyVersion === 2
                              ? SOURCE_COMPONENT_TUTOR_V2_OBSERVED_POLICY
                              : permanentTutors?.startingFrames
                                ? permanentTutors.startingFrames.components
                                  ? permanentTutors.startingFrames.components.withSupport
                                    ? SOURCE_COMPONENT_SUPPORT_OBSERVED_POLICY
                                    : SOURCE_COMPONENT_OBSERVED_POLICY
                                  : permanentTutors.startingFrames.physicalSupport
                                    ? SOURCE_PHYSICAL_SUPPORT_OBSERVED_POLICY
                                    : permanentTutors.startingFrames.physicalRecovery
                                      ? SOURCE_PHYSICAL_RECOVERY_OBSERVED_POLICY
                                      : permanentTutors.startingFrames.startupProgress
                                        ? SOURCE_STARTING_FRAME_V2_OBSERVED_POLICY
                                        : SOURCE_STARTING_FRAME_OBSERVED_POLICY
                                : permanentTutors
                                  ? SOURCE_PERMANENT_TUTOR_OBSERVED_POLICY
                                  : tutorSources
                                    ? support
                                      ? SOURCE_TUTOR_SUPPORT_OBSERVED_POLICY
                                      : SOURCE_TUTOR_OBSERVED_POLICY
                                    : support
                                      ? SOURCE_SUPPORT_OBSERVED_POLICY
                                      : SOURCE_PERMISSION_OBSERVED_POLICY,
      ),
      root: compiled.graph.root,
      routeIds: compiled.graph.routeIds,
      objectiveRouteIds: compiled.graph.objectiveRouteIds,
      programHashes: compiled.graph.programHashes,
      getNode: (id: string): PolicyModelNode => compiled.getNode(id),
      selectAction: compiled.policyAction,
      statistics: compiled.getCompilerStatistics,
      inspectDecision: (id: string) => {
        const node = compiled.getNode(id);
        return structuredClone({
          schemaVersion: tutorSources
            ? "SourceTurnDecisionWitness@2"
            : "SourceTurnDecisionWitness@1",
          visibility: "internal",
          nodeId: id,
          observation: compiled.observations.get(id) ?? null,
          actions:
            node.kind === "decision"
              ? node.actions.map((action) => ({
                  actionId: action.actionId,
                  detail: compiled.actionDetails.get(action.actionId),
                }))
              : [],
        });
      },
    };
  };
}

export function createSourceBoundTurnAccessKernel(
  basic: Basic,
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
) {
  return prepareKernelFactory(basic, raw, rules)();
}

export function analyzeSourceBoundTurnAccessSampled(
  basic: Basic,
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
  sampling: unknown,
) {
  const request = sourceSamplingSchema.parse(sampling);
  let operations = 0;
  const create = prepareKernelFactory(basic, raw, rules, () => {
    if (++operations > request.budget.maximumTotalCompilerOperations)
      fail("Sampling aggregate compiler operation budget exceeded; no partial estimate");
  });
  const initial = create();
  let current = initial,
    kernels = 0;
  const statistics = {
    kernels: 0,
    peakAllocatedStates: 0,
    peakExpandedStates: 0,
    totalCompilerOperations: 0,
  };
  const finish = () => {
    const stats = current.statistics();
    statistics.kernels++;
    statistics.peakAllocatedStates = Math.max(
      statistics.peakAllocatedStates,
      stats.allocatedStates,
    );
    statistics.peakExpandedStates = Math.max(statistics.peakExpandedStates, stats.completedStates);
    statistics.totalCompilerOperations += stats.compilerOperations;
  };
  const estimate = evaluateSeededPolicy(
    {
      schemaVersion:
        request.schemaVersion === "SourceBoundTurnSampling@1"
          ? "SeededPolicyEvaluationInput@1"
          : "SeededPolicyEvaluationInput@2",
      ...(request.schemaVersion === "SourceBoundTurnSampling@2"
        ? { intervalMethod: request.intervalMethod }
        : {}),
      modelHash: initial.modelHash,
      policyHash: initial.policyHash,
      seed: request.seed,
      sampleCount: request.sampleCount,
      confidenceLevel: request.confidenceLevel,
      routeIds: initial.routeIds,
      objectiveRouteIds: initial.objectiveRouteIds,
      budget: { maximumTransitions: request.budget.maximumTransitions },
    },
    () => {
      if (kernels++) {
        finish();
        current = create();
      }
      return current;
    },
  );
  finish();
  return {
    schemaVersion: "SourceBoundTurnPolicyEstimate@1" as const,
    visibility: "internal" as const,
    eventScope: "starting-frame-access-and-payment-by-turn" as const,
    requestHash: hash({ modelHash: initial.modelHash, request }),
    estimate,
    programHashes: initial.programHashes,
    compilerStatistics: statistics,
    limitations: [
      "One observed-progress policy is evaluated; its gap from an optimal policy is not quantified.",
      "Physical mana sources, legal payments, regions, draw order and one land play per turn share the same supported transition kernel.",
      "Unlisted actions, duplicate legendary source names, full route execution, opposing responses, protection and recovery remain outside this model.",
    ],
  };
}

export function analyzeSourceBoundTurnAccessV2(
  basic: Basic,
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
) {
  const compiled = compileSourceBoundTurnAccessV2(basic, raw, rules),
    solution = solveSourceBoundDecision(compiled.graph);
  return {
    ...solution,
    schemaVersion: "SourceBoundTurnAccessResult@2" as const,
    scope: "source-bound-access-and-payment-by-turn" as const,
    statistics: {
      ...solution.statistics,
      compilerOperations: compiled.compilerOperations,
      cardClasses: compiled.cardClasses,
    },
    limitations: [
      ...solution.limitations,
      "Unused mana colors are equivalent only for the declared cost and action grammar; real action witnesses are retained.",
      "An absent production color proves failure only within the declared supported-action model; unsupported actions are not inferred.",
      "No opponent model, full combo execution, protection, recovery or unconditional deck win probability is supplied.",
    ],
  };
}

export function analyzeSourceBoundTurnAccess(
  basic: Basic,
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
) {
  const compiled = compileSourceBoundTurnAccess(basic, raw, rules),
    solution = solveSourceBoundDecision(compiled.graph);
  return {
    ...solution,
    schemaVersion: "SourceBoundTurnAccessResult@1" as const,
    scope: "source-bound-access-and-payment-by-turn" as const,
    statistics: {
      ...solution.statistics,
      compilerOperations: compiled.compilerOperations,
      cardClasses: compiled.cardClasses,
    },
    limitations: [
      ...solution.limitations,
      "One common shuffled library, declared opening hand and supported source programs; no mulligan policy.",
      "Normal land plays, deployment, tapping, summoning sickness, sacrifices, rituals, cleanup and natural draws share one resource state.",
      "Declared source and face modes only; unlisted uses, additional continuous effects, opponent actions, combo execution and recovery are outside this model.",
      "Payable mana costs and required zone slots do not by themselves prove the route's full rules chain or win the game.",
    ],
  };
}

export function analyzeSourceBoundAccess(basic: Basic, raw: unknown) {
  const compiled = compileSourceBoundAccess(basic, raw),
    solution = solveSourceBoundDecision(compiled.graph);
  return {
    ...solution,
    schemaVersion: "SourceBoundAccessResult@1" as const,
    scope: "conditional-access-under-declared-resources" as const,
    statistics: {
      ...solution.statistics,
      compilerOperations: compiled.compilerOperations,
      cardClasses: compiled.cardClasses,
    },
    limitations: [
      ...solution.limitations,
      "The unknown library tail is uniformly shuffled; only the declared prefix order is known.",
      "Declared sources use bound printed hand-cast programs and one shared resource state. Only their supported clauses execute.",
      "The supplied mana/life state is a condition, not a probability of producing those resources by any turn.",
      "No opposing responses, extra triggers, replacement effects, land-play policy, combo execution or unconditional deck win probability is inferred.",
    ],
  };
}
