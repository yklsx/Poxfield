import { TOP_SELECTION_POLICY } from "../../access/top-selection-access";
import {
  createSourceBoundTurnAccessTopSelectionKernelFactory,
  createSourceBoundTurnAccessEquipmentProtectionKernelFactory,
  createSourceBoundTurnAccessAttachmentDrawKernelFactory,
  createSourceBoundTurnAccessScheduledDrawKernelFactory,
  createSourceBoundTurnAccessModalSelectionKernelFactory,
  createSourceBoundTurnAccessSelectionKernelFactory,
  createSourceBoundTurnAccessAdditionalTutorKernelFactory,
  createSourceBoundTurnAccessDemandedDynamicTutorKernelFactory,
  createSourceBoundTurnAccessRankedDynamicTutorKernelFactory,
  createSourceBoundTurnAccessDynamicTutorKernelFactory,
  createSourceBoundTurnAccessComponentTutorV2KernelFactory,
  createSourceBoundTurnAccessPhysicalSupportKernelFactory,
  createSourceBoundTurnAccessComponentSupportKernelFactory,
  createSourceBoundTurnAccessPhysicalRecoveryKernelFactory,
  createSourceBoundTurnAccessStartingFrameV2KernelFactory,
  createSourceBoundTurnAccessPermanentTutorKernelFactory,
  createSourceBoundTurnAccessTutorV2KernelFactory,
  createSourceBoundTurnAccessTutorKernelFactory,
  createSourceBoundTurnAccessSupportKernelFactory,
  createSourceBoundTurnAccessKernelFactory,
  createSourceBoundTurnAccessPermissionKernelFactory,
  compileSourceBoundTurnAccessV2,
} from "../../access/source-bound-access";
import {
  evaluateReusableSeededPolicy,
  SHARED_POLICY_KERNEL_EXECUTION,
} from "../../kernel/shared-policy-kernel";
import { BOUND_EQUIPMENT_PROTECTION_POLICY } from "../../access/equipment-protection";
import { BOUND_ATTACHMENT_DRAW_POLICY } from "../../access/attachment-draw-access";
import { BOUND_SCHEDULED_DRAW_POLICY } from "../../access/scheduled-draw-access";
import { BOUND_DYNAMIC_TUTOR_EXECUTION_POLICY } from "../../access/dynamic-tutor";
import {
  d14SupportSelectionSchema,
  d14SamplingSelectionSchema,
  sampledReadinessSchema,
} from "../d14-sampled-contracts";
import { evaluateSeededPolicy } from "../../kernel/seeded-policy-evaluation";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { solveSourceBoundDecision } from "@/lib/analysis-feasibility/finite-decision";
import { compileObservedEventFamilies } from "@/lib/analysis-feasibility/finite-event-families";
import { type CompactArtifactReader } from "@/modules/data-foundation/semantics/compact-rules-reference";
import { D14_WINDOW_POLICY } from "../d14-window-evaluation";
import {
  jointReadinessEvaluationSchema,
  sourceReadinessCalculationSchema,
  type JointReadinessEvaluation,
} from "../d14-readiness-contracts";
import {
  D14_READINESS_POLICY,
  type D14ReadinessRequest,
  D14_SAMPLED_READINESS_POLICY,
  D14_PERMISSION_READINESS_POLICY,
  D14_TUTOR_READINESS_POLICY,
  D14_EXTENDED_TUTOR_READINESS_POLICY,
  D14_PERMANENT_TUTOR_READINESS_POLICY,
  D14_STARTING_FRAME_READINESS_POLICY,
  D14_COMPONENT_READINESS_POLICY,
  D14_BOUNDED_TUTOR_READINESS_POLICY,
  D14_DYNAMIC_TUTOR_READINESS_POLICY,
  D14_RANKED_READINESS_POLICY,
  D14_DEMANDED_READINESS_POLICY,
  D14_ADDITIONAL_READINESS_POLICY,
  D14_SELECTION_READINESS_POLICY,
  D14_MODAL_SELECTION_READINESS_POLICY,
  D14_SCHEDULED_DRAW_READINESS_POLICY,
  D14_ATTACHMENT_DRAW_READINESS_POLICY,
  D14_EQUIPMENT_PROTECTION_READINESS_POLICY,
  D14_TOP_SELECTION_READINESS_POLICY,
} from "./readiness-policies";
import {
  hashD14ReadinessInput,
  prepareD14Readiness,
  prepareD14TutorReadiness,
  prepareD14PermanentTutorReadiness,
  prepareD14StartingFrameReadiness,
  prepareD14ComponentReadiness,
  prepareD14DynamicTutorReadiness,
  needsDeployedCommander,
  prepareD14AdditionalTutorReadiness,
  prepareD14SelectionReadiness,
  prepareD14ModalSelectionReadiness,
  prepareD14ScheduledDrawReadiness,
  prepareD14AttachmentDrawReadiness,
  prepareD14EquipmentProtectionReadiness,
  prepareD14TopSelectionReadiness,
} from "./readiness-preparers";

export function evaluateD14ReadinessWindows(
  request: D14ReadinessRequest,
  reader: CompactArtifactReader,
): JointReadinessEvaluation {
  const {
    basic,
    ledger,
    rules,
    cards,
    facts,
    sources,
    manaSources,
    turns,
    openingDraws,
    actionCatalog,
    emptyPoints,
    known,
    routes,
    readinessPrograms,
    eventFamilies,
    events,
  } = prepareD14Readiness(request, reader);
  const calculationResults: JointReadinessEvaluation["calculationResults"] = [];
  let sharedTimeline = emptyPoints(routes.some((route) => route.rulesVerdict === "accepted"));
  if (events.length)
    sharedTimeline = turns.map((turn) => {
      const compiled = compileSourceBoundTurnAccessV2(
        basic,
        {
          schemaVersion: "SourceBoundTurnAccessModel@2",
          knownTopCount: 0,
          naturalDraws: openingDraws,
          state: {
            cards,
            hand: [],
            library: cards
              .filter((card) => facts.get(card.oracleId)!.zone !== "command")
              .map((card) => card.physicalId),
            command: cards
              .filter((card) => facts.get(card.oracleId)!.zone === "command")
              .map((card) => card.physicalId),
            battlefield: [],
            graveyard: [],
            exile: [],
            knownPhysicalIds: [],
            phase: "main",
            life: 40,
            mana: { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 },
          },
          turnWindow: { byTurn: turn, drawRule: "multiplayer" },
          manaSources,
          sources,
          events,
          objectiveEventIds: events.map((event) => event.eventId),
          budget: request.budget ?? D14_WINDOW_POLICY.budget,
        },
        { reader, reference: rules },
      );
      const grouped = compileObservedEventFamilies(compiled.graph, eventFamilies);
      const solution = solveSourceBoundDecision(grouped);
      const result = sourceReadinessCalculationSchema.parse({
        ...solution,
        schemaVersion: "SourceBoundReadinessResult@1",
        scope: "source-bound-starting-frame-readiness",
        statistics: {
          ...solution.statistics,
          compilerOperations: compiled.compilerOperations,
          cardClasses: compiled.cardClasses,
        },
      });
      calculationResults.push({ turn, result });
      for (const family of eventFamilies) {
        const route = routes.find((route) => route.eventId === family.eventId)!;
        const probability = result.routeProbabilities.find(
          (row) => row.routeId === family.eventId,
        )!.probability;
        route.windows = route.windows.map((point) =>
          point.turn === turn
            ? {
                turn,
                status: "evaluated",
                probability,
                graphHash: result.graphHash,
                compilerInputHash: result.compilerInputHash,
              }
            : point,
        );
      }
      return {
        turn,
        status: "evaluated" as const,
        probability: result.objectiveProbability,
        graphHash: result.graphHash,
        compilerInputHash: result.compilerInputHash,
      };
    });
  return jointReadinessEvaluationSchema.parse({
    schemaVersion: "JointFeasibilityReport@3",
    nodeVersion: "2.1.0",
    visibility: "internal",
    scope: "accepted-starting-frame-readiness",
    policyVersion: D14_READINESS_POLICY.version,
    snapshotHash: basic.snapshot.contentHash,
    ledgerHash: hash(ledger),
    rules,
    knownComboInputHash: hash(known),
    inputHash: hashD14ReadinessInput({ ...request, reference: rules, knownComboInput: known }),
    modeledEventIds: eventFamilies.map((family) => family.eventId),
    auxiliaryEventIds: events.map((event) => event.eventId),
    actionCatalog,
    routes,
    sharedTimeline,
    calculationResults,
    readinessPrograms,
    eventFamilies,
    assumptions: [
      "Only accepted source variants with all declared starting requirements supported enter the model.",
      "Unlisted or unsupported optional actions are not executed.",
      "One shared resource distribution and policy covers all modeled variants and families.",
      "Optional pregame placements are declined; optional self-recursion casting permissions are not executed.",
      "Starting-frame readiness is not route execution, protection, recovery or an unconditional win probability.",
      "Ordinary multiplayer natural draws apply; no opposing actions, mulligan policy or outside continuous effects.",
    ],
  });
}

export function hashD14SampledInput(request: D14ReadinessRequest, selection: unknown) {
  const parsed = d14SamplingSelectionSchema.parse(selection);
  return hash({
    source: hashD14ReadinessInput(request),
    selection: parsed,
    policy:
      parsed.schemaVersion === "D14SamplingSelection@18"
        ? D14_TOP_SELECTION_READINESS_POLICY
        : parsed.schemaVersion === "D14SamplingSelection@17"
          ? D14_EQUIPMENT_PROTECTION_READINESS_POLICY
          : parsed.schemaVersion === "D14SamplingSelection@16"
            ? D14_ATTACHMENT_DRAW_READINESS_POLICY
            : parsed.schemaVersion === "D14SamplingSelection@15"
              ? D14_SCHEDULED_DRAW_READINESS_POLICY
              : parsed.schemaVersion === "D14SamplingSelection@14"
                ? D14_MODAL_SELECTION_READINESS_POLICY
                : parsed.schemaVersion === "D14SamplingSelection@13"
                  ? D14_SELECTION_READINESS_POLICY
                  : parsed.schemaVersion === "D14SamplingSelection@12"
                    ? D14_ADDITIONAL_READINESS_POLICY
                    : parsed.schemaVersion === "D14SamplingSelection@11"
                      ? D14_DEMANDED_READINESS_POLICY
                      : parsed.schemaVersion === "D14SamplingSelection@10"
                        ? D14_RANKED_READINESS_POLICY
                        : parsed.schemaVersion === "D14SamplingSelection@9"
                          ? D14_DYNAMIC_TUTOR_READINESS_POLICY
                          : parsed.schemaVersion === "D14SamplingSelection@8"
                            ? D14_BOUNDED_TUTOR_READINESS_POLICY
                            : parsed.schemaVersion === "D14SamplingSelection@7"
                              ? D14_COMPONENT_READINESS_POLICY
                              : parsed.schemaVersion === "D14SamplingSelection@6"
                                ? D14_STARTING_FRAME_READINESS_POLICY
                                : parsed.schemaVersion === "D14SamplingSelection@5"
                                  ? D14_PERMANENT_TUTOR_READINESS_POLICY
                                  : parsed.schemaVersion === "D14SamplingSelection@4"
                                    ? D14_EXTENDED_TUTOR_READINESS_POLICY
                                    : parsed.schemaVersion === "D14SamplingSelection@3"
                                      ? D14_TUTOR_READINESS_POLICY
                                      : parsed.schemaVersion === "D14SamplingSelection@2"
                                        ? D14_PERMISSION_READINESS_POLICY
                                        : D14_SAMPLED_READINESS_POLICY,
  });
}

export function evaluateD14SampledReadiness(
  request: D14ReadinessRequest,
  reader: CompactArtifactReader,
  rawSelection: unknown,
) {
  return evaluateD14SampledExecution(request, reader, rawSelection).report;
}

export function evaluateD14ReusableReadiness(
  request: D14ReadinessRequest,
  reader: CompactArtifactReader,
  selection: unknown,
  execution: { policyVersion: "SharedPolicyKernelExecution@1"; maximumObservedNodes: number },
) {
  if (execution.policyVersion !== SHARED_POLICY_KERNEL_EXECUTION.version)
    throw Error("Unknown D14 kernel reuse policy");
  const value = evaluateD14SampledExecution(request, reader, selection, execution),
    body = {
      schemaVersion: "D14ReusableReadinessReport@1" as const,
      visibility: "internal" as const,
      execution,
      readiness: value.report,
      windowExecutions: value.receipts,
    };
  return { ...body, bindingHash: hash(body) };
}

export function evaluateD14SampledExecution(
  request: D14ReadinessRequest,
  reader: CompactArtifactReader,
  rawSelection: unknown,
  execution?: { maximumObservedNodes: number },
) {
  const receipts: Array<{
    turn: number;
    receipt: ReturnType<typeof evaluateReusableSeededPolicy>["execution"] | null;
  }> = [];
  const selection = d14SamplingSelectionSchema.parse(rawSelection);
  const topSelection = selection.schemaVersion === "D14SamplingSelection@18",
    equipment = topSelection || selection.schemaVersion === "D14SamplingSelection@17",
    attachment = equipment || selection.schemaVersion === "D14SamplingSelection@16",
    scheduled = attachment || selection.schemaVersion === "D14SamplingSelection@15",
    modal = scheduled || selection.schemaVersion === "D14SamplingSelection@14",
    selecting = modal || selection.schemaVersion === "D14SamplingSelection@13",
    additional = selecting || selection.schemaVersion === "D14SamplingSelection@12",
    demanded = additional || selection.schemaVersion === "D14SamplingSelection@11",
    ranked = demanded || selection.schemaVersion === "D14SamplingSelection@10",
    dynamic = ranked || selection.schemaVersion === "D14SamplingSelection@9",
    bounded = dynamic || selection.schemaVersion === "D14SamplingSelection@8",
    components = bounded || selection.schemaVersion === "D14SamplingSelection@7",
    starting = components || selection.schemaVersion === "D14SamplingSelection@6",
    permanent = starting || selection.schemaVersion === "D14SamplingSelection@5",
    extended = permanent || selection.schemaVersion === "D14SamplingSelection@4",
    tutors = extended || selection.schemaVersion === "D14SamplingSelection@3",
    permissions = selection.schemaVersion !== "D14SamplingSelection@1";
  const setup = topSelection
    ? prepareD14TopSelectionReadiness(request, reader)
    : equipment
      ? prepareD14EquipmentProtectionReadiness(request, reader)
      : attachment
        ? prepareD14AttachmentDrawReadiness(request, reader)
        : scheduled
          ? prepareD14ScheduledDrawReadiness(request, reader)
          : modal
            ? prepareD14ModalSelectionReadiness(request, reader)
            : selecting
              ? prepareD14SelectionReadiness(request, reader)
              : additional
                ? prepareD14AdditionalTutorReadiness(request, reader)
                : dynamic
                  ? prepareD14DynamicTutorReadiness(request, reader)
                  : components
                    ? prepareD14ComponentReadiness(request, reader, bounded)
                    : starting
                      ? prepareD14StartingFrameReadiness(request, reader)
                      : permanent
                        ? prepareD14PermanentTutorReadiness(request, reader)
                        : tutors
                          ? prepareD14TutorReadiness(request, reader, extended)
                          : prepareD14Readiness(request, reader, {
                              manaSourcePolicy: selection.manaSourcePolicy,
                              resourcePermissions: permissions,
                            });
  const { cards, facts, events, eventFamilies, rules, basic } = setup;
  if (
    "precisionPlan" in selection &&
    selection.precisionPlan &&
    eventFamilies.length > selection.precisionPlan.input.maximumEventFamilies
  )
    throw Error("Event families exceed the predeclared sampling precision capacity");
  const windows = setup.turns.map((turn) => {
    if (!events.length) {
      receipts.push({ turn, receipt: null });
      return {
        turn,
        estimate: null,
        sourceModelHash: null,
        projectionHash: null,
        compilerOperations: 0,
        programHashes: [],
      };
    }
    let compilerOperations = 0;
    const { create, initial } = createD14SampledWindowFactory(
      setup,
      request,
      reader,
      selection,
      turn,
      () => {
        if (++compilerOperations > selection.budget.perWindowMaximumCompilerOperations)
          throw new Error("D-14 aggregate sampling compiler budget exceeded; no partial report");
      },
    );
    const projectionHash = hash({
      version: "SourcePolicyFamilyProjection@1",
      sourceModelHash: initial.modelHash,
      eventFamilies,
    });
    let trials = 0;
    const samplingRequest = {
        schemaVersion: "SeededPolicyEvaluationInput@2",
        modelHash: projectionHash,
        policyHash: initial.policyHash,
        seed: selection.seed,
        sampleCount: selection.sampleCount,
        confidenceLevel: selection.confidenceLevel,
        intervalMethod: selection.intervalMethod,
        routeIds: eventFamilies.map((row) => row.eventId),
        objectiveRouteIds: eventFamilies.map((row) => row.eventId),
        budget: { maximumTransitions: selection.budget.perWindowMaximumTransitions },
      },
      projectedFactory = () => {
        const kernel = trials++ ? create() : initial;
        return {
          ...kernel,
          modelHash: projectionHash,
          getNode: (id: string) => {
            const node = kernel.getNode(id);
            return node.kind !== "terminal"
              ? node
              : {
                  ...node,
                  achievedRouteIds: eventFamilies
                    .filter((family) =>
                      family.memberEventIds.some((member) =>
                        node.achievedRouteIds.includes(member),
                      ),
                    )
                    .map((family) => family.eventId),
                };
          },
        };
      };
    const reused = execution
      ? evaluateReusableSeededPolicy(samplingRequest, projectedFactory, execution)
      : null;
    const estimate = reused?.estimate ?? evaluateSeededPolicy(samplingRequest, projectedFactory);
    receipts.push({ turn, receipt: reused?.execution ?? null });
    return {
      turn,
      estimate,
      sourceModelHash: initial.modelHash,
      projectionHash,
      compilerOperations,
      programHashes: initial.programHashes,
    };
  });
  const report = sampledReadinessSchema.parse({
    schemaVersion: topSelection
      ? "JointFeasibilityReport@21"
      : equipment
        ? "JointFeasibilityReport@20"
        : attachment
          ? "JointFeasibilityReport@19"
          : scheduled
            ? "JointFeasibilityReport@18"
            : modal
              ? "JointFeasibilityReport@17"
              : selecting
                ? "JointFeasibilityReport@16"
                : additional
                  ? "JointFeasibilityReport@15"
                  : demanded
                    ? "JointFeasibilityReport@14"
                    : ranked
                      ? "JointFeasibilityReport@13"
                      : dynamic
                        ? "JointFeasibilityReport@12"
                        : bounded
                          ? "JointFeasibilityReport@11"
                          : components
                            ? "JointFeasibilityReport@10"
                            : starting
                              ? "JointFeasibilityReport@9"
                              : permanent
                                ? "JointFeasibilityReport@8"
                                : extended
                                  ? "JointFeasibilityReport@7"
                                  : tutors
                                    ? "JointFeasibilityReport@6"
                                    : permissions
                                      ? "JointFeasibilityReport@5"
                                      : "JointFeasibilityReport@4",
    nodeVersion: topSelection
      ? "2.70.0"
      : equipment
        ? "2.64.0"
        : attachment
          ? "2.61.0"
          : scheduled
            ? "2.58.0"
            : modal
              ? "2.54.0"
              : selecting
                ? "2.50.0"
                : additional
                  ? "2.46.0"
                  : demanded
                    ? "2.43.0"
                    : ranked
                      ? "2.40.0"
                      : dynamic
                        ? "2.37.0"
                        : bounded
                          ? "2.34.0"
                          : components
                            ? "2.25.0"
                            : starting
                              ? "2.18.0"
                              : permanent
                                ? "2.15.0"
                                : extended
                                  ? "2.12.0"
                                  : tutors
                                    ? "2.9.0"
                                    : permissions
                                      ? "2.5.0"
                                      : "2.3.0",
    visibility: "internal",
    scope: "accepted-starting-frame-declared-policy-estimate",
    coverageScope: "declared-supported-actions",
    snapshotHash: basic.snapshot.contentHash,
    ledgerHash: hash(request.ledger),
    knownComboInputHash: hash(setup.known),
    inputHash: hashD14SampledInput({ ...request, reference: rules }, selection),
    policyVersion: topSelection
      ? D14_TOP_SELECTION_READINESS_POLICY.version
      : equipment
        ? D14_EQUIPMENT_PROTECTION_READINESS_POLICY.version
        : attachment
          ? D14_ATTACHMENT_DRAW_READINESS_POLICY.version
          : scheduled
            ? D14_SCHEDULED_DRAW_READINESS_POLICY.version
            : modal
              ? D14_MODAL_SELECTION_READINESS_POLICY.version
              : selecting
                ? D14_SELECTION_READINESS_POLICY.version
                : additional
                  ? D14_ADDITIONAL_READINESS_POLICY.version
                  : demanded
                    ? D14_DEMANDED_READINESS_POLICY.version
                    : ranked
                      ? D14_RANKED_READINESS_POLICY.version
                      : dynamic
                        ? D14_DYNAMIC_TUTOR_READINESS_POLICY.version
                        : bounded
                          ? D14_BOUNDED_TUTOR_READINESS_POLICY.version
                          : components
                            ? D14_COMPONENT_READINESS_POLICY.version
                            : starting
                              ? D14_STARTING_FRAME_READINESS_POLICY.version
                              : permanent
                                ? D14_PERMANENT_TUTOR_READINESS_POLICY.version
                                : extended
                                  ? D14_EXTENDED_TUTOR_READINESS_POLICY.version
                                  : tutors
                                    ? D14_TUTOR_READINESS_POLICY.version
                                    : permissions
                                      ? D14_PERMISSION_READINESS_POLICY.version
                                      : D14_SAMPLED_READINESS_POLICY.version,
    selection,
    rules,
    actionCatalog: setup.actionCatalog,
    readinessPrograms: setup.readinessPrograms,
    eventFamilies,
    windows,
    routes: setup.routes.map((route) => ({
      routeId: route.routeId,
      eventId: route.eventId,
      rulesVerdict: route.rulesVerdict,
      requirementHash: route.requirementHash,
      reasonCodes: route.reasonCodes,
      measurementKind: route.measurementKind,
      status: eventFamilies.some((family) => family.eventId === route.eventId)
        ? "estimated"
        : route.rulesVerdict === "accepted"
          ? "unquantified"
          : "not-accepted",
    })),
    limitations: [
      "Fixed observed policy under declared supported actions; optimal-policy and model-simplification gaps are not quantified.",
      ...(tutors
        ? [
            "Tutor sources pay from the same physical timeline; a top placement requires an actual later draw, and graveyard placement never satisfies hand slots.",
          ]
        : []),
      ...(permissions
        ? [
            "Source-bound permission acquisition and supported permitted mana-source uses share natural draws, costs, zones and controller-turn expiration; exiled cards do not satisfy hand slots.",
          ]
        : []),
      "Each horizon is a separate conditional model; no coupled cross-horizon policy is asserted.",
      "Accepted starting-frame events are not full route execution, protection, recovery or real-game win probabilities.",
      "Unsupported mandatory scenarios remain unfinished requirements; an estimate does not establish complete deck coverage.",
    ],
  });
  return { report, receipts };
}

export function createD14SampledWindowFactory(
  setup: Pick<
    ReturnType<typeof prepareD14Readiness>,
    | "basic"
    | "cards"
    | "facts"
    | "events"
    | "rules"
    | "openingDraws"
    | "permissionSources"
    | "manaSources"
    | "sources"
  > & {
    tutorSources?: Array<{ physicalId: string; definitionId: string }>;
    permanentTutorSources?: Array<{ physicalId: string; definitionId: string }>;
    startingFrames?: ReturnType<typeof prepareD14StartingFrameReadiness>["startingFrames"];
    componentSources?: Array<{ physicalId: string; faceIndex: number }>;
    dynamicTutorSources?: Array<{ physicalId: string; definitionId: string }>;
    additionalTutorSources?: Array<{ physicalId: string; definitionId: string }>;
    selectionSources?: Array<{ physicalId: string; definitionId: string }>;
    scheduledSources?: Array<{ physicalId: string; definitionId: string }>;
    attachmentSources?: Array<{ physicalId: string; definitionId: string }>;
    equipmentProtectionSources?: Array<{ physicalId: string; definitionId: string }>;
    topSelectionSources?: Array<{ physicalId: string; definitionId: string }>;
  },
  request: D14ReadinessRequest,
  reader: CompactArtifactReader,
  selection: ReturnType<typeof d14SamplingSelectionSchema.parse>,
  turn: number,
  onCompilerSpend?: () => void,
  supportScenarios?: import("zod").infer<typeof d14SupportSelectionSchema>["supportScenarios"],
  recoveryModel?: "physical-bound-restoration@1",
  sharedSupportModel?: "physical-cost-objects@1",
) {
  const { basic, cards, facts, rules } = setup;
  const events = supportScenarios
    ? setup.events.filter((event) =>
        supportScenarios.some((declaration) => declaration.eventId === event.eventId),
      )
    : setup.events;
  const topSelection = selection.schemaVersion === "D14SamplingSelection@18",
    equipment = topSelection || selection.schemaVersion === "D14SamplingSelection@17",
    attachment = equipment || selection.schemaVersion === "D14SamplingSelection@16",
    scheduled = attachment || selection.schemaVersion === "D14SamplingSelection@15",
    modal = scheduled || selection.schemaVersion === "D14SamplingSelection@14",
    selecting = modal || selection.schemaVersion === "D14SamplingSelection@13",
    additional = selecting || selection.schemaVersion === "D14SamplingSelection@12",
    demanded = additional || selection.schemaVersion === "D14SamplingSelection@11",
    ranked = demanded || selection.schemaVersion === "D14SamplingSelection@10",
    dynamic = ranked || selection.schemaVersion === "D14SamplingSelection@9",
    bounded = dynamic || selection.schemaVersion === "D14SamplingSelection@8",
    components = bounded || selection.schemaVersion === "D14SamplingSelection@7",
    starting = components || selection.schemaVersion === "D14SamplingSelection@6",
    permanent = starting || selection.schemaVersion === "D14SamplingSelection@5",
    extended = permanent || selection.schemaVersion === "D14SamplingSelection@4",
    tutors = extended || selection.schemaVersion === "D14SamplingSelection@3",
    permissions = selection.schemaVersion !== "D14SamplingSelection@1";
  if (tutors && !setup.tutorSources)
    throw new Error("Tutor selection lacks its current source projection");
  if (permanent && !setup.permanentTutorSources)
    throw new Error("Missing explicit permanent tutor source projection");
  if (starting && !setup.startingFrames)
    throw new Error("Missing explicit source starting-frame projection");
  if (recoveryModel && !starting)
    throw new Error("Physical recovery requires the explicit source starting-frame method");
  if (sharedSupportModel && (!recoveryModel || !supportScenarios))
    throw new Error("Physical response requires an explicit recovery method and declarations");
  if (components && !setup.componentSources)
    throw new Error("Missing explicit component source projection");
  if (scheduled && !setup.scheduledSources)
    throw Error("Scheduled method lacks its explicit source projection");
  if (attachment && !setup.attachmentSources)
    throw Error("Attachment method lacks explicit source projection");
  if (equipment && !setup.equipmentProtectionSources)
    throw Error("Equipment method lacks its explicit source projection");
  const createFactory = topSelection
    ? createSourceBoundTurnAccessTopSelectionKernelFactory
    : equipment
      ? createSourceBoundTurnAccessEquipmentProtectionKernelFactory
      : attachment
        ? createSourceBoundTurnAccessAttachmentDrawKernelFactory
        : scheduled
          ? createSourceBoundTurnAccessScheduledDrawKernelFactory
          : modal
            ? createSourceBoundTurnAccessModalSelectionKernelFactory
            : selecting
              ? createSourceBoundTurnAccessSelectionKernelFactory
              : additional
                ? createSourceBoundTurnAccessAdditionalTutorKernelFactory
                : demanded
                  ? createSourceBoundTurnAccessDemandedDynamicTutorKernelFactory
                  : ranked
                    ? createSourceBoundTurnAccessRankedDynamicTutorKernelFactory
                    : dynamic
                      ? createSourceBoundTurnAccessDynamicTutorKernelFactory
                      : bounded
                        ? createSourceBoundTurnAccessComponentTutorV2KernelFactory
                        : components
                          ? createSourceBoundTurnAccessComponentSupportKernelFactory
                          : sharedSupportModel
                            ? createSourceBoundTurnAccessPhysicalSupportKernelFactory
                            : recoveryModel
                              ? createSourceBoundTurnAccessPhysicalRecoveryKernelFactory
                              : starting
                                ? createSourceBoundTurnAccessStartingFrameV2KernelFactory
                                : permanent
                                  ? createSourceBoundTurnAccessPermanentTutorKernelFactory
                                  : extended
                                    ? createSourceBoundTurnAccessTutorV2KernelFactory
                                    : tutors
                                      ? createSourceBoundTurnAccessTutorKernelFactory
                                      : supportScenarios
                                        ? createSourceBoundTurnAccessSupportKernelFactory
                                        : permissions
                                          ? createSourceBoundTurnAccessPermissionKernelFactory
                                          : createSourceBoundTurnAccessKernelFactory;
  if (selecting && !setup.selectionSources)
    throw Error("Selection method lacks its source projection");
  if (additional && !setup.additionalTutorSources)
    throw Error("Additional tutor selection lacks its source projection");
  const create = createFactory(
    basic,
    {
      schemaVersion: topSelection
        ? "SourceBoundTurnAccessModel@24"
        : equipment
          ? "SourceBoundTurnAccessModel@23"
          : attachment
            ? "SourceBoundTurnAccessModel@22"
            : scheduled
              ? "SourceBoundTurnAccessModel@21"
              : modal
                ? "SourceBoundTurnAccessModel@20"
                : selecting
                  ? "SourceBoundTurnAccessModel@19"
                  : additional
                    ? "SourceBoundTurnAccessModel@18"
                    : demanded
                      ? "SourceBoundTurnAccessModel@17"
                      : ranked
                        ? "SourceBoundTurnAccessModel@16"
                        : dynamic
                          ? "SourceBoundTurnAccessModel@15"
                          : bounded
                            ? "SourceBoundTurnAccessModel@14"
                            : components
                              ? "SourceBoundTurnAccessModel@13"
                              : sharedSupportModel
                                ? "SourceBoundTurnAccessModel@11"
                                : recoveryModel
                                  ? "SourceBoundTurnAccessModel@10"
                                  : starting
                                    ? "SourceBoundTurnAccessModel@9"
                                    : permanent
                                      ? "SourceBoundTurnAccessModel@7"
                                      : extended
                                        ? "SourceBoundTurnAccessModel@6"
                                        : tutors
                                          ? "SourceBoundTurnAccessModel@5"
                                          : supportScenarios
                                            ? "SourceBoundTurnAccessModel@4"
                                            : permissions
                                              ? "SourceBoundTurnAccessModel@3"
                                              : "SourceBoundTurnAccessModel@2",
      knownTopCount: 0,
      naturalDraws: setup.openingDraws,
      ...(ranked
        ? { policyEvaluation: demanded ? "sampled-chance-demand@1" : "deferred-observed-ranking@1" }
        : {}),
      ...(dynamic
        ? {
            dynamicTutorPolicy: BOUND_DYNAMIC_TUTOR_EXECUTION_POLICY.version,
            dynamicTutorSources: setup.dynamicTutorSources,
          }
        : {}),
      ...(bounded ? { permanentTutorPolicy: "BoundPermanentTutorPolicy@2" } : {}),
      ...(supportScenarios ? { supportScenarios } : {}),
      ...(tutors ? { tutorSources: setup.tutorSources } : {}),
      ...(topSelection
        ? {
            topSelectionPolicy: TOP_SELECTION_POLICY.version,
            topSelectionSources: setup.topSelectionSources,
          }
        : {}),
      ...(equipment
        ? {
            equipmentProtectionPolicy: BOUND_EQUIPMENT_PROTECTION_POLICY.version,
            equipmentProtectionSources: setup.equipmentProtectionSources,
          }
        : {}),
      ...(attachment
        ? {
            attachmentDrawPolicy: BOUND_ATTACHMENT_DRAW_POLICY.version,
            attachmentSources: setup.attachmentSources,
          }
        : {}),
      ...(scheduled
        ? {
            scheduledDrawPolicy: BOUND_SCHEDULED_DRAW_POLICY.version,
            scheduledSources: setup.scheduledSources,
          }
        : {}),
      ...(selecting
        ? {
            selectionSources: setup.selectionSources,
            selectionAccessPolicy: modal
              ? "BoundSelectionAccessPolicy@2"
              : "BoundSelectionAccessPolicy@1",
          }
        : {}),
      ...(additional
        ? {
            ordinaryTutorPolicy: "BoundTutorStatePolicy@3",
            additionalTutorPolicy: "BoundAdditionalTutorPolicy@1",
            additionalTutorSources: setup.additionalTutorSources,
          }
        : {}),
      ...(recoveryModel ? { recoveryModel } : {}),
      ...(sharedSupportModel ? { sharedSupportModel } : {}),
      ...(components
        ? {
            componentModel: "componentModel" in selection ? selection.componentModel : undefined,
            componentSources: setup.componentSources!.filter(
              (source) =>
                (additional && Boolean(setup.additionalTutorSources?.length)) ||
                events.some((event) =>
                  event.slots.some(
                    (slot) =>
                      slot.zone === "battlefield" && slot.physicalIds.includes(source.physicalId),
                  ),
                ) ||
                supportScenarios?.some(
                  (declaration) =>
                    declaration.sourcePhysicalId === source.physicalId ||
                    (facts.get(
                      cards.find((card) => card.physicalId === source.physicalId)!.oracleId,
                    )!.zone === "command" &&
                      needsDeployedCommander(basic, cards, declaration)),
                ),
            ),
            componentSupportModel: "source-bound-components-with-physical-support@1",
            recoveryModel: "physical-bound-restoration@1",
            sharedSupportModel: "physical-cost-objects@1",
          }
        : {}),
      ...(starting
        ? {
            chanceEquivalence: selecting
              ? "oracle-classes@1"
              : dynamic
                ? (selection.schemaVersion === "D14SamplingSelection@11" ||
                    selection.schemaVersion === "D14SamplingSelection@12") &&
                  (!additional || setup.additionalTutorSources?.length === 0) &&
                  selection.chanceClassPolicy === "supported-predicates-without-dynamic@1" &&
                  setup.dynamicTutorSources?.length === 0
                  ? "source-predicate-classes@1"
                  : "oracle-classes@1"
                : "source-predicate-classes@1",
            startingFrames: setup.startingFrames!.filter((frame) =>
              events.some((event) => event.eventId === frame.eventId),
            ),
          }
        : {}),
      ...(permanent ? { permanentTutorSources: setup.permanentTutorSources } : {}),
      ...(permissions ? { permissionSources: setup.permissionSources } : {}),
      state: {
        cards,
        hand: [],
        library: cards
          .filter((card) => facts.get(card.oracleId)!.zone !== "command")
          .map((card) => card.physicalId),
        command: cards
          .filter((card) => facts.get(card.oracleId)!.zone === "command")
          .map((card) => card.physicalId),
        battlefield: [],
        graveyard: [],
        exile: [],
        knownPhysicalIds: [],
        phase: "main",
        life: 40,
        mana: { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 },
      },
      turnWindow: { byTurn: turn, drawRule: "multiplayer" },
      manaSources: setup.manaSources,
      sources: setup.sources,
      events,
      objectiveEventIds: events.map((event) => event.eventId),
      budget: request.budget ?? D14_WINDOW_POLICY.budget,
    },
    { reader, reference: rules, sourcePolicy: selection.manaSourcePolicy },
    onCompilerSpend,
  );
  return { create, initial: create() };
}
