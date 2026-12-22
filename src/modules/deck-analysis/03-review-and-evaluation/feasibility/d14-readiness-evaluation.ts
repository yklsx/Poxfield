import { compileBoundTopSelection, TOP_SELECTION_POLICY } from "../access/top-selection-access";
import {
  SOURCE_TOP_SELECTION_OBSERVED_POLICY,
  createSourceBoundTurnAccessTopSelectionKernelFactory,
} from "../access/source-bound-access";
import {
  evaluateReusableSeededPolicy,
  SHARED_POLICY_KERNEL_EXECUTION,
} from "../kernel/shared-policy-kernel";
import { BOUND_TARGETED_COUNTER_PROTECTION_POLICY } from "../access/targeted-counter-protection";
import { bindAccessSource } from "../access/access-window";
import {
  BOUND_EQUIPMENT_PROTECTION_POLICY,
  compileBoundEquipmentProtectionProgram,
} from "../access/equipment-protection";
import {
  SOURCE_EQUIPMENT_PROTECTION_OBSERVED_POLICY,
  createSourceBoundTurnAccessEquipmentProtectionKernelFactory,
} from "../access/source-bound-access";
import {
  compileBoundAttachmentDrawProgram,
  BOUND_ATTACHMENT_DRAW_POLICY,
} from "../access/attachment-draw-access";
import {
  createSourceBoundTurnAccessAttachmentDrawKernelFactory,
  SOURCE_ATTACHMENT_DRAW_OBSERVED_POLICY,
} from "../access/source-bound-access";
import {
  compileBoundScheduledDrawProgram,
  BOUND_SCHEDULED_DRAW_POLICY,
} from "../access/scheduled-draw-access";
import {
  createSourceBoundTurnAccessScheduledDrawKernelFactory,
  SOURCE_SCHEDULED_DRAW_OBSERVED_POLICY,
} from "../access/source-bound-access";
import {
  compileBoundSelectionAccessProgramV2,
  BOUND_MODAL_SELECTION_POLICY,
} from "../access/modal-selection-access";
import {
  createSourceBoundTurnAccessModalSelectionKernelFactory,
  SOURCE_MODAL_SELECTION_OBSERVED_POLICY,
} from "../access/source-bound-access";
import {
  compileBoundSelectionAccessProgram,
  BOUND_SELECTION_ACCESS_POLICY,
} from "../access/selection-access";
import {
  createSourceBoundTurnAccessSelectionKernelFactory,
  SOURCE_SELECTION_OBSERVED_POLICY,
} from "../access/source-bound-access";
import {
  PHYSICAL_COMPONENT_ADDITIONAL_RECOVERY_POLICY,
  PHYSICAL_COMPONENT_ADDITIONAL_SUPPORT_POLICY,
} from "../access/source-bound-access";
import {
  compileBoundAdditionalCostTutorProgram,
  BOUND_ADDITIONAL_TUTOR_POLICY,
} from "../access/additional-cost-tutor";
import { compileBoundTutorProgramV3, BOUND_TUTOR_STATE_V3_POLICY } from "../access/access-window";
import {
  createSourceBoundTurnAccessAdditionalTutorKernelFactory,
  SOURCE_ADDITIONAL_TUTOR_OBSERVED_POLICY,
} from "../access/source-bound-access";
export {
  planPolicySamplingBudget,
  verifyPolicySamplingBudgetPlan,
} from "../kernel/policy-sampling-budget";
import { POLICY_SAMPLING_BUDGET_POLICY } from "../kernel/policy-sampling-budget";
import {
  createSourceBoundTurnAccessDemandedDynamicTutorKernelFactory,
  SOURCE_DEMANDED_DYNAMIC_TUTOR_OBSERVED_POLICY,
} from "../access/source-bound-access";
import {
  createSourceBoundTurnAccessRankedDynamicTutorKernelFactory,
  SOURCE_RANKED_DYNAMIC_TUTOR_OBSERVED_POLICY,
} from "../access/source-bound-access";
import {
  compileBoundPermanentTutorProgramV2,
  BOUND_PERMANENT_TUTOR_V2_POLICY,
} from "../access/access-window";
import {
  compileBoundDynamicTutorProgram,
  compileBoundDynamicTutorEntryProgram,
  BOUND_DYNAMIC_TUTOR_EXECUTION_POLICY,
  DYNAMIC_TUTOR_PROPOSAL_POLICY,
} from "../access/dynamic-tutor";
import {
  createSourceBoundTurnAccessDynamicTutorKernelFactory,
  SOURCE_DYNAMIC_TUTOR_OBSERVED_POLICY,
} from "../access/source-bound-access";
import {
  createSourceBoundTurnAccessComponentTutorV2KernelFactory,
  SOURCE_COMPONENT_TUTOR_V2_OBSERVED_POLICY,
} from "../access/source-bound-access";
import {
  createSourceBoundTurnAccessPhysicalSupportKernelFactory,
  SOURCE_PHYSICAL_SUPPORT_OBSERVED_POLICY,
  PHYSICAL_SUPPORT_POLICY,
} from "../access/source-bound-access";
import {
  createSourceBoundTurnAccessComponentSupportKernelFactory,
  SOURCE_COMPONENT_SUPPORT_OBSERVED_POLICY,
  BOUND_COMPONENT_EXECUTION_POLICY,
  PHYSICAL_COMPONENT_SUPPORT_POLICY,
  PHYSICAL_COMPONENT_RECOVERY_POLICY,
} from "../access/source-bound-access";
import {
  compileBoundComponentProgram,
  BOUND_COMPONENT_DEPLOYMENT_POLICY,
} from "../access/access-window";
import { createBoundManaExecutor } from "../access/mana-window";
import type { ComponentActionCatalog } from "./joint-window-contracts";
import {
  createSourceBoundTurnAccessPhysicalRecoveryKernelFactory,
  SOURCE_PHYSICAL_RECOVERY_OBSERVED_POLICY,
  PHYSICAL_RECOVERY_POLICY,
} from "../access/source-bound-access";
import {
  createComboStartingFrameExecutor,
  COMBO_STARTING_FRAME_POLICY,
  type ComboReadinessInput,
} from "../access/combo-readiness";
import {
  createSourceBoundTurnAccessStartingFrameV2KernelFactory,
  SOURCE_STARTING_FRAME_V2_OBSERVED_POLICY,
} from "../access/source-bound-access";
import {
  compileBoundPermanentTutorProgram,
  BOUND_PERMANENT_TUTOR_POLICY,
} from "../access/access-window";
import {
  createSourceBoundTurnAccessPermanentTutorKernelFactory,
  SOURCE_PERMANENT_TUTOR_OBSERVED_POLICY,
} from "../access/source-bound-access";
import { compileBoundTutorProgramV2, BOUND_TUTOR_STATE_V2_POLICY } from "../access/access-window";
import { createSourceBoundTurnAccessTutorV2KernelFactory } from "../access/source-bound-access";
import { compileBoundTutorProgram, BOUND_TUTOR_STATE_POLICY } from "../access/access-window";
import {
  SOURCE_TUTOR_SUPPORT_OBSERVED_POLICY,
  SOURCE_TUTOR_OBSERVED_POLICY,
  createSourceBoundTurnAccessTutorKernelFactory,
} from "../access/source-bound-access";
import type { TutorActionCatalog } from "./joint-window-contracts";
import {
  d14SupportSelectionSchema,
  conditionalSupportReadinessSchema,
} from "./d14-sampled-contracts";
import {
  createSourceBoundTurnAccessSupportKernelFactory,
  SOURCE_SUPPORT_OBSERVED_POLICY,
  SHARED_SUPPORT_TRANSITION_POLICY,
} from "../access/source-bound-access";
import { d14SamplingSelectionSchema, sampledReadinessSchema } from "./d14-sampled-contracts";
import {
  createSourceBoundTurnAccessKernelFactory,
  createSourceBoundTurnAccessPermissionKernelFactory,
  SOURCE_OBSERVED_POLICY,
  SOURCE_PERMISSION_OBSERVED_POLICY,
  SOURCE_PERMISSION_TRANSITION_POLICY,
} from "../access/source-bound-access";
import { RESOURCE_PERMISSION_PAYMENT_SEQUENCE_POLICY } from "../access/resource-permission-window";
import { evaluateSeededPolicy } from "../kernel/seeded-policy-evaluation";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { solveSourceBoundDecision } from "@/lib/analysis-feasibility/finite-decision";
import { compileObservedEventFamilies } from "@/lib/analysis-feasibility/finite-event-families";
import type { CompactArtifactReader } from "@/modules/data-foundation/semantics/compact-rules-reference";
import {
  compileSourceBoundTurnAccessV2,
  RESOURCE_EQUIVALENCE_POLICY,
} from "../access/source-bound-access";
import {
  prepareD14Windows,
  D14_WINDOW_POLICY,
  D14_OPTIONAL_MODE_POLICY,
  type D14WindowRequest,
} from "./d14-window-evaluation";
import {
  compileComboReadiness,
  compileHandReadinessEvent,
  COMBO_READINESS_POLICY,
} from "../access/combo-readiness";
import {
  knownComboWindowInputSchema,
  jointReadinessEvaluationSchema,
  sourceReadinessCalculationSchema,
  type KnownComboWindowInput,
  type JointReadinessEvaluation,
} from "./d14-readiness-contracts";

export const D14_READINESS_POLICY = Object.freeze({
  version: "D14ReadinessPolicy@1",
  sourcePolicy: COMBO_READINESS_POLICY,
  resourcePolicy: D14_WINDOW_POLICY,
  equivalencePolicy: RESOURCE_EQUIVALENCE_POLICY,
  optionalModePolicy: D14_OPTIONAL_MODE_POLICY,
  allAcceptedVariantsRequired: true,
  samePolicyFamilyUnion: true,
});
export type D14ReadinessRequest = Omit<D14WindowRequest, "ledger"> & {
  knownComboInput: KnownComboWindowInput;
  ledger: D14WindowRequest["ledger"] & { ledgerHash: string };
};

export function hashD14ReadinessInput(request: D14ReadinessRequest): string {
  return hash({
    cardFacts: request.basic.cardFacts,
    profiles: request.basic.intrinsicCapabilities.cards,
    rules: request.reference,
    known: knownComboWindowInputSchema.parse(request.knownComboInput),
    ledger: request.ledger,
    openingDraws: request.openingDraws ?? D14_WINDOW_POLICY.openingDraws,
    turns: [...(request.turns ?? D14_WINDOW_POLICY.turns)].sort((a, b) => a - b),
    budget: request.budget ?? D14_WINDOW_POLICY.budget,
    policy: D14_READINESS_POLICY,
  });
}

/** Accepted source prerequisites become event programs. There is no generic-MV
 * replacement for a missing fee and no hand projection of battlefield sources. */
export function prepareD14Readiness(
  request: D14ReadinessRequest,
  reader: CompactArtifactReader,
  options?: {
    manaSourcePolicy?:
      "BoundManaSourcePolicy@1" | "BoundManaSourcePolicy@2" | "BoundManaSourcePolicy@3";
    resourcePermissions?: boolean;
    permanentTutorPolicy?: "BoundPermanentTutorPolicy@2";
    permanentTutorSources?: Array<{ oracleId: string; definitionId: string }>;
  },
) {
  const known = knownComboWindowInputSchema.parse(request.knownComboInput);
  if (
    known.snapshotHash !== request.basic.snapshot.contentHash ||
    known.retrieval.deckSnapshotHash !== known.snapshotHash ||
    known.cardFactsHash !== hash(request.basic.cardFacts)
  )
    throw new Error("D-14 known combo facts/snapshot identity mismatch");
  const setup = prepareD14Windows(request, reader, {
    recognizeOptionalSelfModes: true,
    manaSourcePolicy: options?.manaSourcePolicy,
    resourcePermissions: options?.resourcePermissions,
    ...(options?.permanentTutorPolicy
      ? { permanentTutorPolicy: options.permanentTutorPolicy }
      : {}),
    ...(options?.permanentTutorSources
      ? { permanentTutorSources: options.permanentTutorSources }
      : {}),
  });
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
    backgroundReasons,
    emptyPoints,
  } = setup;
  const routes: JointReadinessEvaluation["routes"] = setup.routes.map((route) => ({
    ...route,
    measurementKind:
      route.targetKind === "plan-path" ? "declared-component-budget" : "source-starting-frame",
  }));
  const readinessPrograms: JointReadinessEvaluation["readinessPrograms"] = [];
  const eventFamilies: JointReadinessEvaluation["eventFamilies"] = [];
  const events = setup.events.map((event) => {
    const memberId = "component:" + event.eventId;
    const route = routes.find((route) => route.eventId === event.eventId)!;
    eventFamilies.push({
      eventId: route.eventId,
      memberEventIds: [memberId],
      requirementHashes: [route.requirementHash],
    });
    return { ...event, eventId: memberId };
  });
  const candidates = new Map(
    known.retrieval.candidates.map((candidate) => [candidate.candidateId, candidate]),
  );
  if (candidates.size !== known.retrieval.candidates.length)
    throw new Error("Duplicate known source candidate identity");
  const sourceRoutes = new Map(known.routeGroups.routes.map((route) => [route.routeId, route]));
  if (sourceRoutes.size !== known.routeGroups.routes.length)
    throw new Error("Duplicate known route identity");
  for (const status of ledger.comboStatuses)
    if (!candidates.has(status.candidateId))
      throw new Error("Ledger candidate has no known source binding");
  for (const candidate of candidates.values()) {
    const statuses = ledger.comboStatuses.filter(
      (status) => status.candidateId === candidate.candidateId,
    );
    if (statuses.length !== 1)
      throw new Error("Missing or conflicting known candidate ledger decision");
    const status = statuses[0];
    if (status.routeId === null) {
      if (status.finalVerdict === "accepted")
        throw new Error("Accepted known candidate has no route binding");
      continue;
    }
    const route = sourceRoutes.get(status.routeId);
    if (!route) throw new Error("Known candidate refers to a missing route");
    readinessPrograms.push(
      compileComboReadiness({ basic, candidate, route, ledger: request.ledger }),
    );
  }
  for (const route of routes.filter((route) => route.targetKind === "combo-route")) {
    if (route.rulesVerdict !== "accepted") continue;
    const sourceRoute = sourceRoutes.get(route.routeId);
    if (!sourceRoute) throw new Error("Accepted route has no known source group");
    const variants = readinessPrograms.filter(
      (program) => program.routeId === route.routeId && program.rulesVerdict === "accepted",
    );
    if (!variants.length) throw new Error("Accepted route has no accepted source variant");
    const compiled = variants.map((program) => {
      const candidate = candidates.get(program.candidateId)!;
      return compileHandReadinessEvent(
        { basic, candidate, route: sourceRoute, ledger: request.ledger },
        program,
      );
    });
    const reasons = [
      ...new Set([...backgroundReasons, ...compiled.flatMap((event) => event.reasonCodes)]),
    ].sort();
    route.reasonCodes = reasons;
    route.requirementHash = hash(variants.map((program) => program.programHash).sort());
    if (reasons.length || compiled.some((event) => event.status !== "supported")) continue;
    const members: string[] = [];
    for (const event of compiled) {
      if (event.status !== "supported")
        throw new Error("Unquantified source variant cannot enter a readiness event");
      const input = event.event!;
      members.push(input.eventId);
      events.push({
        eventId: input.eventId,
        manaCosts: input.manaCosts,
        slots: input.slots.map((slot) => ({
          zone: slot.zone,
          physicalIds: cards
            .filter((card) => slot.oracleIds.includes(card.oracleId))
            .map((card) => card.physicalId),
        })),
      });
    }
    eventFamilies.push({
      eventId: route.eventId,
      memberEventIds: members,
      requirementHashes: variants.map((program) => program.programHash),
    });
  }
  if (events.length > 8) throw new Error("D-14 readiness event budget exceeded");
  return { ...setup, known, routes, readinessPrograms, eventFamilies, events };
}
export const D14_TUTOR_PROJECTION_POLICY = Object.freeze({
  version: "D14TutorProjectionPolicy@1",
  sourceSelection: "first-supported-single-spell-tutor-mode-per-physical-card",
  targets: "bound-selector-over-actual-library",
  alternatives: "explicitly-declined-not-simultaneous",
  unsupported: "retained-in-action-catalog-not-assumed-free",
});
export function prepareD14TutorReadiness(
  request: D14ReadinessRequest,
  reader: CompactArtifactReader,
  extended = false,
  permanentTutorSources?: Array<{ oracleId: string; definitionId: string }>,
  boundedTutors = false,
) {
  const setup = prepareD14Readiness(request, reader, {
    manaSourcePolicy: "BoundManaSourcePolicy@3",
    resourcePermissions: true,
    ...(boundedTutors ? { permanentTutorPolicy: "BoundPermanentTutorPolicy@2" as const } : {}),
    ...(permanentTutorSources ? { permanentTutorSources } : {}),
  });
  const tutors: TutorActionCatalog = [],
    tutorSources: Array<{ physicalId: string; definitionId: string }> = [];
  for (const card of setup.basic.intrinsicCapabilities.cards)
    for (const [index, ability] of card.profile.abilities.entries()) {
      if (
        !("instructions" in ability) ||
        !ability.instructions.some(
          (instruction) =>
            ("operation" in instruction
              ? instruction.operation
              : "kind" in instruction
                ? instruction.kind
                : "") === "search",
        )
      )
        continue;
      const binding = card.abilities.find((binding) => binding.pointer === "/abilities/" + index)!;
      const fact = setup.facts.get(card.oracleId)!,
        compiled = (extended ? compileBoundTutorProgramV2 : compileBoundTutorProgram)(setup.basic, {
          oracleId: card.oracleId,
          definitionId: binding.definitionId,
        });
      const alreadySelected = tutorSources.some((source) =>
        setup.cards.some(
          (physical) =>
            physical.physicalId === source.physicalId && physical.oracleId === card.oracleId,
        ),
      );
      const selected = compiled.supported && fact.zone !== "command" && !alreadySelected;
      tutors.push({
        useId: "tutor:" + binding.definitionId,
        oracleId: card.oracleId,
        definitionId: binding.definitionId,
        faceIndex: ability.origin.faceIndex,
        kind: "tutor",
        status: compiled.supported ? "supported" : "unsupported",
        selectedForExecution: selected,
        reason: !compiled.supported
          ? compiled.reason
          : selected
            ? null
            : alreadySelected
              ? "declined-alternate-tutor-mode"
              : "tutor-source-region-not-selected",
        programHash: compiled.supported ? hash(compiled.program) : null,
      });
      if (selected)
        for (const physical of setup.cards.filter(
          (physical) => physical.oracleId === card.oracleId,
        ))
          tutorSources.push({
            physicalId: physical.physicalId,
            definitionId: binding.definitionId,
          });
    }
  const sourceDefinitions = new Set(tutors.map((row) => row.definitionId));
  const actionCatalog: TutorActionCatalog = [
    ...setup.actionCatalog.filter(
      (row) => row.kind !== "access" || !sourceDefinitions.has(row.definitionId),
    ),
    ...tutors,
  ];
  return { ...setup, actionCatalog, tutorSources };
}

export function prepareD14PermanentTutorReadiness(
  request: D14ReadinessRequest,
  reader: CompactArtifactReader,
  boundedTutors = false,
) {
  const rows: TutorActionCatalog = [],
    refs: Array<{ oracleId: string; definitionId: string }> = [];
  for (const card of request.basic.intrinsicCapabilities.cards)
    for (const [index, ability] of card.profile.abilities.entries()) {
      if (
        ability.kind === "spell" ||
        !("instructions" in ability) ||
        !ability.instructions.some(
          (instruction) =>
            ("operation" in instruction
              ? instruction.operation
              : "kind" in instruction
                ? instruction.kind
                : "") === "search",
        )
      )
        continue;
      const binding = card.abilities.find((binding) => binding.pointer === "/abilities/" + index)!;
      const compiled = (
          boundedTutors ? compileBoundPermanentTutorProgramV2 : compileBoundPermanentTutorProgram
        )(request.basic, { oracleId: card.oracleId, definitionId: binding.definitionId }),
        selected = compiled.supported && !refs.some((ref) => ref.oracleId === card.oracleId);
      rows.push({
        useId: "permanent-tutor:" + binding.definitionId,
        oracleId: card.oracleId,
        definitionId: binding.definitionId,
        faceIndex: ability.origin.faceIndex,
        kind: "tutor",
        status: compiled.supported ? "supported" : "unsupported",
        selectedForExecution: selected,
        reason: compiled.supported
          ? selected
            ? null
            : "declined-alternate-permanent-tutor-mode"
          : compiled.reason,
        programHash: compiled.supported ? hash(compiled.program) : null,
      });
      if (selected) refs.push({ oracleId: card.oracleId, definitionId: binding.definitionId });
    }
  const setup = prepareD14TutorReadiness(request, reader, true, refs, boundedTutors),
    replaced = new Set(rows.map((row) => row.definitionId)),
    permanentTutorSources = refs.flatMap((ref) =>
      setup.cards
        .filter((card) => card.oracleId === ref.oracleId)
        .map((card) => ({ physicalId: card.physicalId, definitionId: ref.definitionId })),
    );
  return {
    ...setup,
    actionCatalog: [
      ...setup.actionCatalog.filter((row) => !replaced.has(row.definitionId)),
      ...rows,
    ],
    permanentTutorSources,
  };
}

export function prepareD14StartingFrameReadiness(
  request: D14ReadinessRequest,
  reader: CompactArtifactReader,
) {
  return projectD14StartingFrames(prepareD14PermanentTutorReadiness(request, reader), request);
}
function projectD14StartingFrames<
  T extends Omit<ReturnType<typeof prepareD14PermanentTutorReadiness>, "actionCatalog"> & {
    actionCatalog: ComponentActionCatalog;
  },
>(
  setup: T,
  request: D14ReadinessRequest,
  componentSources: Array<{ physicalId: string; faceIndex: number }> = [],
) {
  const comboRoutes = new Set(
      setup.routes
        .filter((route) => route.targetKind === "combo-route")
        .map((route) => route.eventId),
    ),
    oldComboMembers = new Set(
      setup.eventFamilies
        .filter((family) => comboRoutes.has(family.eventId))
        .flatMap((family) => family.memberEventIds),
    );
  const events = setup.events.filter((event) => !oldComboMembers.has(event.eventId)),
    eventFamilies = setup.eventFamilies.filter((family) => !comboRoutes.has(family.eventId)),
    startingFrames: Array<{
      eventId: string;
      input: ComboReadinessInput;
      program: ReturnType<typeof compileComboReadiness>;
    }> = [];
  for (const route of setup.routes.filter(
    (route) => route.targetKind === "combo-route" && route.rulesVerdict === "accepted",
  )) {
    const variants = setup.readinessPrograms.filter(
        (program) => program.routeId === route.routeId && program.rulesVerdict === "accepted",
      ),
      reasons = [...setup.backgroundReasons],
      members: typeof startingFrames = [];
    if (!variants.length)
      throw new Error("Accepted source route has no complete starting-frame variants");
    for (const program of variants) {
      reasons.push(...program.reasonCodes);
      if (
        program.slots.some(
          (slot) =>
            slot.zones.length !== 1 ||
            !["hand", "battlefield", "graveyard", "command"].includes(slot.zones[0]),
        )
      )
        reasons.push("source-zone-alternatives-or-region-not-modeled");
      const deployed = new Set(
        [...setup.manaSources, ...setup.permanentTutorSources, ...componentSources].map(
          (source) => source.physicalId,
        ),
      );
      if (
        program.slots.some(
          (slot) =>
            slot.zones.includes("battlefield") &&
            slot.oracleIds.some((oracleId) =>
              setup.cards.some(
                (card) => card.oracleId === oracleId && !deployed.has(card.physicalId),
              ),
            ),
        )
      )
        reasons.push("required-source-battlefield-deployment-not-modeled");
      const candidate = setup.known.retrieval.candidates.find(
          (candidate) => candidate.candidateId === program.candidateId,
        )!,
        sourceRoute = setup.known.routeGroups.routes.find(
          (sourceRoute) => sourceRoute.routeId === program.routeId,
        )!,
        input = { basic: setup.basic, candidate, route: sourceRoute, ledger: request.ledger };
      createComboStartingFrameExecutor(input, program);
      members.push({ eventId: "ready:" + program.candidateId, input, program });
    }
    route.reasonCodes = [...new Set(reasons)].sort();
    route.requirementHash = hash(variants.map((program) => program.programHash).sort());
    if (reasons.length) continue;
    for (const member of members) {
      startingFrames.push(member);
      events.push({
        eventId: member.eventId,
        manaCosts: [member.program.startupPayment.expression!],
        slots: member.program.slots.flatMap((slot) =>
          Array.from({ length: slot.quantity }, () => ({
            zone: slot.zones[0] as "hand" | "battlefield" | "graveyard" | "command",
            physicalIds: setup.cards
              .filter((card) => slot.oracleIds.includes(card.oracleId))
              .map((card) => card.physicalId),
          })),
        ),
      });
    }
    eventFamilies.push({
      eventId: route.eventId,
      memberEventIds: members.map((member) => member.eventId),
      requirementHashes: variants.map((program) => program.programHash),
    });
  }
  if (events.length > 8) throw new Error("D-14 source starting-frame event budget exceeded");
  return { ...setup, events, eventFamilies, startingFrames };
}

export function prepareD14ComponentReadiness(
  request: D14ReadinessRequest,
  reader: CompactArtifactReader,
  boundedTutors = false,
) {
  const setup = prepareD14PermanentTutorReadiness(request, reader, boundedTutors),
    wanted = new Set(
      setup.readinessPrograms
        .filter((program) => program.rulesVerdict === "accepted")
        .flatMap((program) =>
          program.slots
            .filter((slot) => slot.zones.includes("battlefield"))
            .flatMap((slot) => slot.oracleIds),
        ),
    ),
    deployed = new Set(
      [...setup.manaSources, ...setup.permanentTutorSources].map((source) => source.physicalId),
    ),
    occupied = new Set(
      [...setup.sources, ...setup.permissionSources, ...setup.tutorSources].map(
        (source) => source.physicalId,
      ),
    ),
    componentSources: Array<{ physicalId: string; faceIndex: number }> = [],
    rows: ComponentActionCatalog = [];
  for (const oracleId of [...wanted].sort()) {
    const physical = setup.cards.filter((card) => card.oracleId === oracleId);
    if (physical.every((card) => deployed.has(card.physicalId))) continue;
    const compiled = compileBoundComponentProgram(setup.basic, { oracleId, faceIndex: 0 }),
      overlap = physical.some((card) => occupied.has(card.physicalId)),
      selected = compiled.supported && !overlap;
    rows.push({
      useId: "component:" + oracleId + ":face:0",
      oracleId,
      faceIndex: 0,
      definitionId: null,
      kind: "component",
      status: compiled.supported ? "supported" : "unsupported",
      selectedForExecution: selected,
      reason: !compiled.supported
        ? compiled.reason
        : overlap
          ? "component-lifecycle-overlaps-selected-action"
          : null,
      programHash: compiled.supported ? compiled.program.programHash : null,
    });
    if (selected)
      componentSources.push(
        ...physical
          .filter((card) => !deployed.has(card.physicalId))
          .map((card) => ({ physicalId: card.physicalId, faceIndex: 0 })),
      );
  }
  const componentRefs = [
      ...new Map(
        componentSources.map((source) => {
          const oracleId = setup.cards.find(
            (card) => card.physicalId === source.physicalId,
          )!.oracleId;
          return [oracleId + ":" + source.faceIndex, { oracleId, faceIndex: source.faceIndex }];
        }),
      ).values(),
    ],
    permanentTutorRefs = [
      ...new Map(
        setup.permanentTutorSources.map((source) => {
          const oracleId = setup.cards.find(
            (card) => card.physicalId === source.physicalId,
          )!.oracleId;
          return [
            oracleId + ":" + source.definitionId,
            { oracleId, definitionId: source.definitionId },
          ];
        }),
      ).values(),
    ],
    mana = createBoundManaExecutor({
      basic: setup.basic,
      reader,
      reference: setup.rules,
      sourcePolicy: "BoundManaSourcePolicy@3",
      ...(boundedTutors ? { permanentTutorPolicy: "BoundPermanentTutorPolicy@2" as const } : {}),
      componentSources: componentRefs,
      permanentTutorSources: permanentTutorRefs,
    });
  const actionCatalog = setup.actionCatalog.map((row) => {
    if (row.kind !== "mana") return row;
    const compiled = mana.compile({ oracleId: row.oracleId, faceIndex: row.faceIndex });
    if (compiled.supported !== (row.status === "supported"))
      throw new Error("Component policy unexpectedly changed native mana acceptance");
    return { ...row, programHash: compiled.supported ? hash(compiled.program) : null };
  });
  const projected = projectD14StartingFrames(
      { ...setup, actionCatalog },
      request,
      componentSources,
    ),
    required = new Set(
      projected.events.flatMap((event) =>
        event.slots
          .filter((slot) => slot.zone === "battlefield")
          .flatMap((slot) => slot.physicalIds),
      ),
    ),
    selected = componentSources.filter((source) => required.has(source.physicalId)),
    selectedOracles = new Set(
      selected.map(
        (source) => setup.cards.find((card) => card.physicalId === source.physicalId)!.oracleId,
      ),
    );
  return {
    ...projected,
    componentSources: selected,
    actionCatalog: [
      ...projected.actionCatalog,
      ...rows.map((row) =>
        row.selectedForExecution && !selectedOracles.has(row.oracleId)
          ? {
              ...row,
              selectedForExecution: false,
              reason: "component-not-used-by-a-modeled-source-frame",
            }
          : row,
      ),
    ],
  };
}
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

export const D14_SAMPLED_READINESS_POLICY = Object.freeze({
  version: "D14SampledReadinessPolicy@1",
  readiness: D14_READINESS_POLICY,
  observedPolicy: SOURCE_OBSERVED_POLICY,
  familyProjection: "same-terminal-any-member@1",
  methodSelection: "explicit-before-execution",
  horizonPolicy: "separate-conditional-models",
  unmodeledExecution: "never-inferred",
});
export const D14_PERMISSION_READINESS_POLICY = Object.freeze({
  ...D14_SAMPLED_READINESS_POLICY,
  version: "D14SampledReadinessPolicy@2",
  observedPolicy: SOURCE_PERMISSION_OBSERVED_POLICY,
  permissions: RESOURCE_PERMISSION_PAYMENT_SEQUENCE_POLICY,
  transitions: SOURCE_PERMISSION_TRANSITION_POLICY,
  regions: "physical-exile-is-never-hand",
  sourceAlternatives: "first-supported-bound-permission-mode-in-action-catalog",
});
export const D14_TUTOR_READINESS_POLICY = Object.freeze({
  ...D14_PERMISSION_READINESS_POLICY,
  version: "D14SampledReadinessPolicy@3",
  observedPolicy: SOURCE_TUTOR_OBSERVED_POLICY,
  tutors: BOUND_TUTOR_STATE_POLICY,
  tutorProjection: D14_TUTOR_PROJECTION_POLICY,
  access: "actual-library-selection-and-destination-sharing-source-and-event-payment",
});
export const D14_TUTOR_SUPPORT_POLICY = Object.freeze({
  version: "D14TutorSupportReadinessPolicy@1",
  readiness: D14_TUTOR_READINESS_POLICY,
  observedPolicy: SOURCE_TUTOR_SUPPORT_OBSERVED_POLICY,
  transitions: SHARED_SUPPORT_TRANSITION_POLICY,
});
export const D14_EXTENDED_TUTOR_READINESS_POLICY = Object.freeze({
  ...D14_TUTOR_READINESS_POLICY,
  version: "D14SampledReadinessPolicy@4",
  tutors: BOUND_TUTOR_STATE_V2_POLICY,
});
export const D14_EXTENDED_TUTOR_SUPPORT_POLICY = Object.freeze({
  ...D14_TUTOR_SUPPORT_POLICY,
  version: "D14TutorSupportReadinessPolicy@2",
  readiness: D14_EXTENDED_TUTOR_READINESS_POLICY,
});
export const D14_PERMANENT_TUTOR_READINESS_POLICY = Object.freeze({
  ...D14_EXTENDED_TUTOR_READINESS_POLICY,
  version: "D14SampledReadinessPolicy@5",
  permanentTutors: BOUND_PERMANENT_TUTOR_POLICY,
  observedPolicy: SOURCE_PERMANENT_TUTOR_OBSERVED_POLICY,
});
export const D14_PERMANENT_TUTOR_SUPPORT_POLICY = Object.freeze({
  ...D14_EXTENDED_TUTOR_SUPPORT_POLICY,
  version: "D14TutorSupportReadinessPolicy@3",
  readiness: D14_PERMANENT_TUTOR_READINESS_POLICY,
  observedPolicy: SOURCE_PERMANENT_TUTOR_OBSERVED_POLICY,
});
export const D14_STARTING_FRAME_READINESS_POLICY = Object.freeze({
  ...D14_PERMANENT_TUTOR_READINESS_POLICY,
  version: "D14SampledReadinessPolicy@6",
  startingFrames: COMBO_STARTING_FRAME_POLICY,
  observedPolicy: SOURCE_STARTING_FRAME_V2_OBSERVED_POLICY,
});
export const D14_COMPONENT_READINESS_POLICY = Object.freeze({
  ...D14_STARTING_FRAME_READINESS_POLICY,
  version: "D14SampledReadinessPolicy@7",
  components: BOUND_COMPONENT_DEPLOYMENT_POLICY,
  componentExecution: BOUND_COMPONENT_EXECUTION_POLICY,
  observedPolicy: SOURCE_COMPONENT_SUPPORT_OBSERVED_POLICY,
});
export const D14_BOUNDED_TUTOR_READINESS_POLICY = Object.freeze({
  ...D14_COMPONENT_READINESS_POLICY,
  version: "D14SampledReadinessPolicy@8",
  permanentTutors: BOUND_PERMANENT_TUTOR_V2_POLICY,
  observedPolicy: SOURCE_COMPONENT_TUTOR_V2_OBSERVED_POLICY,
});
export const D14_DYNAMIC_TUTOR_READINESS_POLICY = Object.freeze({
  ...D14_BOUNDED_TUTOR_READINESS_POLICY,
  version: "D14SampledReadinessPolicy@9",
  dynamicTutorPolicy: BOUND_DYNAMIC_TUTOR_EXECUTION_POLICY,
  proposals: DYNAMIC_TUTOR_PROPOSAL_POLICY,
  observedPolicy: SOURCE_DYNAMIC_TUTOR_OBSERVED_POLICY,
});
export function prepareD14DynamicTutorReadiness(
  request: D14ReadinessRequest,
  reader: CompactArtifactReader,
) {
  const base = prepareD14ComponentReadiness(request, reader, true),
    rows: ComponentActionCatalog = [],
    refs: Array<{ oracleId: string; definitionId: string }> = [],
    entries = new Map<
      string,
      Extract<
        ReturnType<typeof compileBoundDynamicTutorEntryProgram>,
        { supported: true }
      >["program"]
    >();
  for (const card of request.basic.intrinsicCapabilities.cards)
    for (const binding of card.abilities) {
      const ability = card.profile.abilities[Number(binding.pointer.split("/")[2])];
      if (
        !("instructions" in ability) ||
        !ability.instructions.some(
          (i) => ("operation" in i ? i.operation : "kind" in i ? i.kind : "") === "search",
        )
      )
        continue;
      const face = request.basic.cardFacts
        .find((f) => f.oracleId === card.oracleId)!
        .faces.find((f) => f.faceIndex === ability.origin.faceIndex)!;
      if (
        !/mana value (?:X or less|equal to 1 plus the sacrificed creature)/.test(
          face.oracleText ?? "",
        )
      )
        continue;
      const c = compileBoundDynamicTutorProgram(request.basic, {
          oracleId: card.oracleId,
          definitionId: binding.definitionId,
        }),
        selected = c.supported && !refs.some((r) => r.oracleId === card.oracleId);
      rows.push({
        useId: "dynamic-tutor:" + binding.definitionId,
        oracleId: card.oracleId,
        definitionId: binding.definitionId,
        faceIndex: face.faceIndex,
        kind: "tutor",
        status: c.supported ? "supported" : "unsupported",
        selectedForExecution: selected,
        reason: c.supported ? (selected ? null : "declined-alternate-dynamic-mode") : c.reason,
        programHash: c.supported ? c.program.programHash : null,
      });
      if (selected) refs.push({ oracleId: card.oracleId, definitionId: binding.definitionId });
    }
  for (const fact of request.basic.cardFacts.filter((f) =>
    f.faces[0].cardTypes.includes("Creature"),
  )) {
    const c = compileBoundDynamicTutorEntryProgram(request.basic, fact.oracleId);
    if (c.supported) entries.set(fact.oracleId, c.program);
  }
  const dynamicTutorSources = refs.flatMap((ref) =>
      base.cards
        .filter((c) => c.oracleId === ref.oracleId)
        .map((c) => ({ physicalId: c.physicalId, definitionId: ref.definitionId })),
    ),
    replaced = new Set(rows.map((r) => r.definitionId)),
    candidateOracles = new Set(
      refs.flatMap((ref) => {
        const c = compileBoundDynamicTutorProgram(request.basic, ref);
        return c.supported ? c.program.candidateOracleIds : [];
      }),
    ),
    modeledEntries = base.cards
      .filter((c) => entries.has(c.oracleId) && candidateOracles.has(c.oracleId))
      .map((c) => ({ physicalId: c.physicalId, faceIndex: 0 }));
  const permanentTutorSources = base.permanentTutorSources.map((ref) => ({
      oracleId: base.cards.find((c) => c.physicalId === ref.physicalId)!.oracleId,
      definitionId: ref.definitionId,
    })),
    componentRefs = base.componentSources.map((ref) => ({
      oracleId: base.cards.find((c) => c.physicalId === ref.physicalId)!.oracleId,
      faceIndex: ref.faceIndex,
    })),
    mana = createBoundManaExecutor({
      basic: request.basic,
      reader,
      reference: base.rules,
      sourcePolicy: "BoundManaSourcePolicy@3",
      permanentTutorPolicy: "BoundPermanentTutorPolicy@2",
      permanentTutorSources,
      componentSources: componentRefs,
      dynamicTutorPolicy: BOUND_DYNAMIC_TUTOR_EXECUTION_POLICY.version,
      dynamicTutorSources: refs,
      dynamicEntryOracleIds: [...entries.keys()],
    });
  const actionCatalog: ComponentActionCatalog = [
    ...base.actionCatalog
      .filter((row) => !replaced.has(row.definitionId))
      .map((row) => {
        if (row.kind !== "mana") return row;
        const c = mana.compile({ oracleId: row.oracleId, faceIndex: row.faceIndex });
        return { ...row, programHash: c.supported ? hash(c.program) : null };
      }),
    ...rows,
    ...[...entries]
      .filter(([oracleId]) => candidateOracles.has(oracleId))
      .map(([oracleId, p]) => ({
        useId: "dynamic-entry:" + oracleId,
        oracleId,
        definitionId: null,
        faceIndex: 0,
        kind: "component" as const,
        status: "supported" as const,
        selectedForExecution: true,
        reason: null,
        programHash: p.programHash,
      })),
  ];
  const componentSources = [...base.componentSources],
    deployed = new Set(
      [
        ...base.manaSources,
        ...base.permanentTutorSources,
        ...componentSources,
        ...modeledEntries,
      ].map((s) => s.physicalId),
    ),
    events = [...base.events],
    eventFamilies = [...base.eventFamilies];
  for (const route of base.routes.filter(
    (r) => r.targetKind === "plan-path" && r.rulesVerdict === "accepted",
  )) {
    const path = request.ledger.finalPlan.paths.find((p) => p.claimId === route.routeId)!;
    if (path.requiredZones.length !== 1 || path.requiredZones[0] !== "battlefield") continue;
    for (const oracleId of path.keySlotOracleIds)
      for (const physical of base.cards.filter((c) => c.oracleId === oracleId)) {
        if (deployed.has(physical.physicalId)) continue;
        const c = compileBoundComponentProgram(request.basic, { oracleId, faceIndex: 0 });
        if (c.supported) {
          componentSources.push({ physicalId: physical.physicalId, faceIndex: 0 });
          deployed.add(physical.physicalId);
        }
      }
    const reasons = route.reasonCodes.filter(
      (r) => r !== "slot-specific-zone-and-transition-not-modeled",
    );
    if (
      path.keySlotOracleIds.some(
        (oracleId) =>
          !base.cards.some((c) => c.oracleId === oracleId && deployed.has(c.physicalId)),
      )
    )
      reasons.push("dynamic-plan-entry-lifecycle-not-modeled");
    route.reasonCodes = [...new Set(reasons)].sort();
    if (reasons.length) continue;
    const eventId = "component:" + route.eventId;
    if (!events.some((e) => e.eventId === eventId)) {
      events.push({
        eventId,
        manaCosts: ["{" + path.manaThreshold + "}"],
        slots: path.keySlotOracleIds.map((oracleId) => ({
          zone: "battlefield" as const,
          physicalIds: base.cards.filter((c) => c.oracleId === oracleId).map((c) => c.physicalId),
        })),
      });
      eventFamilies.push({
        eventId: route.eventId,
        memberEventIds: [eventId],
        requirementHashes: [route.requirementHash],
      });
    }
  }
  if (events.length > 8) throw new Error("Dynamic plan event capacity exceeded; no partial model");
  return {
    ...projectD14StartingFrames(
      { ...base, componentSources, actionCatalog, events, eventFamilies },
      request,
      [...componentSources, ...modeledEntries],
    ),
    dynamicTutorSources,
    dynamicEntryOracleIds: [...entries.keys()],
  };
}
export const D14_COMPONENT_SUPPORT_POLICY = Object.freeze({
  version: "D14ComponentSupportPolicy@1",
  readiness: D14_COMPONENT_READINESS_POLICY,
  observedPolicy: SOURCE_COMPONENT_SUPPORT_OBSERVED_POLICY,
  physicalSupport: PHYSICAL_COMPONENT_SUPPORT_POLICY,
  physicalRecovery: PHYSICAL_COMPONENT_RECOVERY_POLICY,
  projection: "source-frames-and-paid-support-actor-lifecycles",
});
export const D14_STARTING_FRAME_SUPPORT_POLICY = Object.freeze({
  ...D14_PERMANENT_TUTOR_SUPPORT_POLICY,
  version: "D14TutorSupportReadinessPolicy@4",
  readiness: D14_STARTING_FRAME_READINESS_POLICY,
  observedPolicy: SOURCE_STARTING_FRAME_V2_OBSERVED_POLICY,
});
export const D14_PHYSICAL_RESPONSE_SUPPORT_POLICY = Object.freeze({
  version: "D14PhysicalResponseSupportPolicy@1",
  readiness: D14_STARTING_FRAME_READINESS_POLICY,
  observedPolicy: SOURCE_PHYSICAL_SUPPORT_OBSERVED_POLICY,
  transitions: SHARED_SUPPORT_TRANSITION_POLICY,
  physicalSupport: PHYSICAL_SUPPORT_POLICY,
});
export const D14_PHYSICAL_RECOVERY_SUPPORT_POLICY = Object.freeze({
  version: "D14PhysicalRecoverySupportPolicy@1",
  readiness: D14_STARTING_FRAME_READINESS_POLICY,
  observedPolicy: SOURCE_PHYSICAL_RECOVERY_OBSERVED_POLICY,
  transitions: SHARED_SUPPORT_TRANSITION_POLICY,
  physicalRecovery: PHYSICAL_RECOVERY_POLICY,
});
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
function evaluateD14SampledExecution(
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

function needsDeployedCommander(
  basic: D14ReadinessRequest["basic"],
  cards: Array<{ physicalId: string; oracleId: string }>,
  declaration: ReturnType<typeof d14SupportSelectionSchema.parse>["supportScenarios"][number],
) {
  if (!declaration.alternativeDefinitionId) return false;
  const oracleId = cards.find((card) => card.physicalId === declaration.sourcePhysicalId)?.oracleId,
    card = basic.intrinsicCapabilities.cards.find((card) => card.oracleId === oracleId),
    binding = card?.abilities.find(
      (binding) => binding.definitionId === declaration.alternativeDefinitionId,
    ),
    ability = binding && card?.profile.abilities[Number(binding.pointer.split("/")[2])];
  if (
    !ability ||
    ability.kind !== "static" ||
    !("instructions" in ability) ||
    !("conditions" in ability) ||
    !("queries" in ability)
  )
    throw new Error("Unbound component support alternative");
  if (
    !ability.instructions.some(
      (instruction) =>
        String(instruction.operation) === "alternative-cost" &&
        /^You may cast this spell without paying its mana cost\.$/i.test(
          instruction.statement.replace(/\s+/g, " ").trim(),
        ),
    )
  )
    return false;
  const condition = ability.conditions.find((condition) =>
    /^You control a commander(?: permanent on the battlefield)?\.$/i.test(condition.statement),
  );
  if (!condition) return false;
  if (
    !ability.queries.some(
      (query) =>
        condition.queryKeys.includes(query.queryKey) &&
        query.kind === "objects" &&
        query.location.kind === "zone" &&
        query.location.zone === "battlefield" &&
        query.perspective === "you" &&
        query.relation === "controlled-by" &&
        query.qualifier === "commander",
    )
  )
    throw new Error("Commander support condition lacks its bound battlefield query");
  return true;
}
function prepareComponentSupportSetup(
  request: D14ReadinessRequest,
  reader: CompactArtifactReader,
  scenarios: ReturnType<typeof d14SupportSelectionSchema.parse>["supportScenarios"],
  boundedTutors = false,
  dynamicTutors = false,
  additionalTutors = false,
  selectionAccess = false,
  modalSelection = false,
  scheduledDraw = false,
  attachmentDraw = false,
  equipmentProtection = false,
  topSelection = false,
) {
  const dynamicSetup = topSelection
      ? prepareD14TopSelectionReadiness(request, reader)
      : equipmentProtection
        ? prepareD14EquipmentProtectionReadiness(request, reader)
        : attachmentDraw
          ? prepareD14AttachmentDrawReadiness(request, reader)
          : scheduledDraw
            ? prepareD14ScheduledDrawReadiness(request, reader)
            : modalSelection
              ? prepareD14ModalSelectionReadiness(request, reader)
              : selectionAccess
                ? prepareD14SelectionReadiness(request, reader)
                : additionalTutors
                  ? prepareD14AdditionalTutorReadiness(request, reader)
                  : dynamicTutors
                    ? prepareD14DynamicTutorReadiness(request, reader)
                    : null,
    setup = dynamicSetup ?? prepareD14ComponentReadiness(request, reader, boundedTutors),
    componentSources = [...setup.componentSources],
    actionCatalog: ComponentActionCatalog = [...setup.actionCatalog],
    deployed = new Set(
      [...setup.manaSources, ...setup.permanentTutorSources, ...componentSources].map(
        (source) => source.physicalId,
      ),
    ),
    occupied = new Set(
      [...setup.sources, ...setup.permissionSources, ...setup.tutorSources].map(
        (source) => source.physicalId,
      ),
    );
  function deploy(physical: (typeof setup.cards)[number], faceIndex: number) {
    if (deployed.has(physical.physicalId)) return;
    const compiled = compileBoundComponentProgram(setup.basic, {
      oracleId: physical.oracleId,
      faceIndex,
    });
    if (!compiled.supported || occupied.has(physical.physicalId))
      throw new Error(
        "Support source deployment outside declared component lifecycle: " +
          (!compiled.supported ? compiled.reason : "overlapping-action"),
      );
    componentSources.push({ physicalId: physical.physicalId, faceIndex });
    deployed.add(physical.physicalId);
    const useId = "component:" + physical.oracleId + ":face:" + faceIndex,
      row = {
        useId,
        oracleId: physical.oracleId,
        faceIndex,
        definitionId: null,
        kind: "component" as const,
        status: "supported" as const,
        selectedForExecution: true,
        reason: null,
        programHash: compiled.program.programHash,
      },
      index = actionCatalog.findIndex((row) => row.useId === useId);
    if (index < 0) actionCatalog.push(row);
    else actionCatalog[index] = row;
  }
  for (const declaration of scenarios) {
    const physical = setup.cards.find((card) => card.physicalId === declaration.sourcePhysicalId),
      card = setup.basic.intrinsicCapabilities.cards.find(
        (card) => card.oracleId === physical?.oracleId,
      ),
      binding = card?.abilities.find(
        (binding) => binding.definitionId === declaration.definitionId,
      ),
      ability = binding && card?.profile.abilities[Number(binding.pointer.split("/")[2])];
    if (!physical || !binding || !ability) throw new Error("Unbound auxiliary support source");
    if (ability.kind === "activated") deploy(physical, ability.origin.faceIndex);
    if (needsDeployedCommander(setup.basic, setup.cards, declaration)) {
      const commanders = setup.cards.filter(
          (card) => setup.facts.get(card.oracleId)!.zone === "command",
        ),
        expressible = commanders.filter(
          (card) =>
            deployed.has(card.physicalId) ||
            (!occupied.has(card.physicalId) &&
              compileBoundComponentProgram(setup.basic, { oracleId: card.oracleId, faceIndex: 0 })
                .supported),
        );
      if (!expressible.length)
        throw new Error(
          "Commander-dependent support lacks a declared deployable commander lifecycle",
        );
      for (const commander of expressible) deploy(commander, 0);
    }
  }
  const refs = componentSources.map((source) => ({
      oracleId: setup.cards.find((card) => card.physicalId === source.physicalId)!.oracleId,
      faceIndex: source.faceIndex,
    })),
    permanentTutorSources = setup.permanentTutorSources.map((source) => ({
      oracleId: setup.cards.find((card) => card.physicalId === source.physicalId)!.oracleId,
      definitionId: source.definitionId,
    })),
    mana = createBoundManaExecutor({
      basic: setup.basic,
      reader,
      reference: setup.rules,
      sourcePolicy: "BoundManaSourcePolicy@3",
      ...(boundedTutors ? { permanentTutorPolicy: "BoundPermanentTutorPolicy@2" as const } : {}),
      componentSources: refs,
      permanentTutorSources,
      ...(dynamicSetup
        ? {
            dynamicTutorPolicy: BOUND_DYNAMIC_TUTOR_EXECUTION_POLICY.version,
            dynamicTutorSources: dynamicSetup.dynamicTutorSources.map((s) => ({
              oracleId: setup.cards.find((c) => c.physicalId === s.physicalId)!.oracleId,
              definitionId: s.definitionId,
            })),
            dynamicEntryOracleIds: dynamicSetup.dynamicEntryOracleIds,
          }
        : {}),
    });
  return {
    ...setup,
    componentSources,
    actionCatalog: actionCatalog.map((row) => {
      if (row.kind !== "mana") return row;
      const compiled = mana.compile({ oracleId: row.oracleId, faceIndex: row.faceIndex });
      return { ...row, programHash: compiled.supported ? hash(compiled.program) : null };
    }),
  };
}
export const D14_DYNAMIC_TUTOR_SUPPORT_POLICY = Object.freeze({
  ...D14_COMPONENT_SUPPORT_POLICY,
  version: "D14ComponentSupportPolicy@3",
  readiness: D14_DYNAMIC_TUTOR_READINESS_POLICY,
  observedPolicy: SOURCE_DYNAMIC_TUTOR_OBSERVED_POLICY,
});
export const D14_BOUNDED_TUTOR_SUPPORT_POLICY = Object.freeze({
  ...D14_COMPONENT_SUPPORT_POLICY,
  version: "D14ComponentSupportPolicy@2",
  readiness: D14_BOUNDED_TUTOR_READINESS_POLICY,
  observedPolicy: SOURCE_COMPONENT_TUTOR_V2_OBSERVED_POLICY,
});
export function prepareD14SupportReadiness(
  request: D14ReadinessRequest,
  reader: CompactArtifactReader,
  rawSelection: unknown,
) {
  const selection = d14SupportSelectionSchema.parse(rawSelection);
  const setup =
    selection.schemaVersion === "D14SupportSelection@19"
      ? prepareComponentSupportSetup(
          { ...request, turns: selection.turns },
          reader,
          selection.supportScenarios,
          true,
          true,
          true,
          true,
          true,
          true,
          true,
          true,
          true,
        )
      : selection.schemaVersion === "D14SupportSelection@18"
        ? prepareComponentSupportSetup(
            { ...request, turns: selection.turns },
            reader,
            selection.supportScenarios,
            true,
            true,
            true,
            true,
            true,
            true,
            true,
            true,
          )
        : selection.schemaVersion === "D14SupportSelection@17"
          ? prepareComponentSupportSetup(
              { ...request, turns: selection.turns },
              reader,
              selection.supportScenarios,
              true,
              true,
              true,
              true,
              true,
              true,
              true,
            )
          : selection.schemaVersion === "D14SupportSelection@16"
            ? prepareComponentSupportSetup(
                { ...request, turns: selection.turns },
                reader,
                selection.supportScenarios,
                true,
                true,
                true,
                true,
                true,
                true,
              )
            : selection.schemaVersion === "D14SupportSelection@15"
              ? prepareComponentSupportSetup(
                  { ...request, turns: selection.turns },
                  reader,
                  selection.supportScenarios,
                  true,
                  true,
                  true,
                  true,
                  true,
                )
              : selection.schemaVersion === "D14SupportSelection@14"
                ? prepareComponentSupportSetup(
                    { ...request, turns: selection.turns },
                    reader,
                    selection.supportScenarios,
                    true,
                    true,
                    true,
                    true,
                  )
                : selection.schemaVersion === "D14SupportSelection@8" ||
                    selection.schemaVersion === "D14SupportSelection@9" ||
                    selection.schemaVersion === "D14SupportSelection@10" ||
                    selection.schemaVersion === "D14SupportSelection@11" ||
                    selection.schemaVersion === "D14SupportSelection@12" ||
                    selection.schemaVersion === "D14SupportSelection@13"
                  ? prepareComponentSupportSetup(
                      { ...request, turns: selection.turns },
                      reader,
                      selection.supportScenarios,
                      selection.schemaVersion !== "D14SupportSelection@8",
                      selection.schemaVersion === "D14SupportSelection@10" ||
                        selection.schemaVersion === "D14SupportSelection@11" ||
                        selection.schemaVersion === "D14SupportSelection@12" ||
                        selection.schemaVersion === "D14SupportSelection@13",
                      selection.schemaVersion === "D14SupportSelection@13",
                    )
                  : [
                        "D14SupportSelection@5",
                        "D14SupportSelection@6",
                        "D14SupportSelection@7",
                      ].includes(selection.schemaVersion)
                    ? prepareD14StartingFrameReadiness(
                        { ...request, turns: selection.turns },
                        reader,
                      )
                    : selection.schemaVersion === "D14SupportSelection@4"
                      ? prepareD14PermanentTutorReadiness(
                          { ...request, turns: selection.turns },
                          reader,
                        )
                      : selection.schemaVersion !== "D14SupportSelection@1"
                        ? prepareD14TutorReadiness(
                            { ...request, turns: selection.turns },
                            reader,
                            selection.schemaVersion === "D14SupportSelection@3",
                          )
                        : prepareD14Readiness({ ...request, turns: selection.turns }, reader, {
                            manaSourcePolicy: selection.sampling.manaSourcePolicy,
                            resourcePermissions: true,
                          });
  const ids = new Set(selection.supportScenarios.map((row) => row.eventId));
  const eventBindings = [...ids].sort().map((eventId) => {
    const family = setup.eventFamilies.find((family) => family.memberEventIds.includes(eventId));
    if (!family || !setup.events.some((event) => event.eventId === eventId))
      throw new Error("Support declaration lacks a current accepted source event: " + eventId);
    if (family.memberEventIds.some((member) => !ids.has(member)))
      throw new Error(
        "Support declaration omits a required source variant of its accepted route family",
      );
    return { eventId, familyEventId: family.eventId, requirementHashes: family.requirementHashes };
  });
  return { selection, setup, eventBindings };
}
export function hashD14SupportInput(request: D14ReadinessRequest, selection: unknown) {
  const parsed = d14SupportSelectionSchema.parse(selection);
  return hash({
    parentInputHash: hashD14SampledInput(request, parsed.sampling),
    supportSelection: parsed,
    observedPolicy:
      parsed.schemaVersion === "D14SupportSelection@19"
        ? SOURCE_TOP_SELECTION_OBSERVED_POLICY
        : parsed.schemaVersion === "D14SupportSelection@18"
          ? SOURCE_EQUIPMENT_PROTECTION_OBSERVED_POLICY
          : parsed.schemaVersion === "D14SupportSelection@17"
            ? SOURCE_ATTACHMENT_DRAW_OBSERVED_POLICY
            : parsed.schemaVersion === "D14SupportSelection@16"
              ? SOURCE_SCHEDULED_DRAW_OBSERVED_POLICY
              : parsed.schemaVersion === "D14SupportSelection@15"
                ? SOURCE_MODAL_SELECTION_OBSERVED_POLICY
                : parsed.schemaVersion === "D14SupportSelection@14"
                  ? SOURCE_SELECTION_OBSERVED_POLICY
                  : parsed.schemaVersion === "D14SupportSelection@13"
                    ? SOURCE_ADDITIONAL_TUTOR_OBSERVED_POLICY
                    : parsed.schemaVersion === "D14SupportSelection@12"
                      ? SOURCE_DEMANDED_DYNAMIC_TUTOR_OBSERVED_POLICY
                      : parsed.schemaVersion === "D14SupportSelection@11"
                        ? SOURCE_RANKED_DYNAMIC_TUTOR_OBSERVED_POLICY
                        : parsed.schemaVersion === "D14SupportSelection@10"
                          ? SOURCE_DYNAMIC_TUTOR_OBSERVED_POLICY
                          : parsed.schemaVersion === "D14SupportSelection@9"
                            ? SOURCE_COMPONENT_TUTOR_V2_OBSERVED_POLICY
                            : parsed.schemaVersion === "D14SupportSelection@8"
                              ? SOURCE_COMPONENT_SUPPORT_OBSERVED_POLICY
                              : parsed.schemaVersion === "D14SupportSelection@7"
                                ? SOURCE_PHYSICAL_SUPPORT_OBSERVED_POLICY
                                : parsed.schemaVersion === "D14SupportSelection@6"
                                  ? SOURCE_PHYSICAL_RECOVERY_OBSERVED_POLICY
                                  : parsed.schemaVersion === "D14SupportSelection@5"
                                    ? SOURCE_STARTING_FRAME_V2_OBSERVED_POLICY
                                    : parsed.schemaVersion === "D14SupportSelection@4"
                                      ? SOURCE_PERMANENT_TUTOR_OBSERVED_POLICY
                                      : parsed.schemaVersion !== "D14SupportSelection@1"
                                        ? SOURCE_TUTOR_SUPPORT_OBSERVED_POLICY
                                        : SOURCE_SUPPORT_OBSERVED_POLICY,
    transitionPolicy: SHARED_SUPPORT_TRANSITION_POLICY,
    method:
      parsed.schemaVersion === "D14SupportSelection@19"
        ? "accepted-bound-top-selection-support@1"
        : parsed.schemaVersion === "D14SupportSelection@17"
          ? "accepted-bound-attachment-draw-support@1"
          : parsed.schemaVersion === "D14SupportSelection@16"
            ? "accepted-bound-scheduled-draw-support@1"
            : parsed.schemaVersion === "D14SupportSelection@15"
              ? "accepted-bound-modal-selection-support@1"
              : parsed.schemaVersion === "D14SupportSelection@14"
                ? "accepted-bound-selection-support@1"
                : parsed.schemaVersion === "D14SupportSelection@13"
                  ? "accepted-additional-casting-tutor-support@1"
                  : parsed.schemaVersion === "D14SupportSelection@12"
                    ? "accepted-sampled-chance-demand-support@1"
                    : parsed.schemaVersion === "D14SupportSelection@11"
                      ? "accepted-deferred-observed-support@1"
                      : parsed.schemaVersion === "D14SupportSelection@10"
                        ? "accepted-source-bound-dynamic-support@1"
                        : parsed.schemaVersion === "D14SupportSelection@9"
                          ? "accepted-source-bound-component-support@2"
                          : parsed.schemaVersion === "D14SupportSelection@8"
                            ? "accepted-source-bound-component-support@1"
                            : parsed.schemaVersion === "D14SupportSelection@7"
                              ? "accepted-source-bound-physical-response-support@1"
                              : parsed.schemaVersion === "D14SupportSelection@6"
                                ? "accepted-source-bound-physical-recovery-support@1"
                                : parsed.schemaVersion === "D14SupportSelection@5"
                                  ? "accepted-source-bound-starting-frame-support@1"
                                  : parsed.schemaVersion === "D14SupportSelection@4"
                                    ? "accepted-source-bound-shared-tutor-support@3"
                                    : parsed.schemaVersion === "D14SupportSelection@3"
                                      ? "accepted-source-bound-shared-tutor-support@2"
                                      : parsed.schemaVersion !== "D14SupportSelection@1"
                                        ? "accepted-source-bound-shared-tutor-support@1"
                                        : "accepted-source-bound-shared-support@1",
  });
}
export function evaluateD14SupportReadiness(
  request: D14ReadinessRequest,
  reader: CompactArtifactReader,
  rawSelection: unknown,
) {
  return evaluateD14SupportExecution(request, reader, rawSelection).report;
}
export function evaluateD14ReusableSupport(
  request: D14ReadinessRequest,
  reader: CompactArtifactReader,
  selection: unknown,
  execution: { policyVersion: "SharedPolicyKernelExecution@1"; maximumObservedNodes: number },
) {
  if (execution.policyVersion !== SHARED_POLICY_KERNEL_EXECUTION.version)
    throw Error("Unknown D14 kernel reuse policy");
  const value = evaluateD14SupportExecution(request, reader, selection, execution),
    body = {
      schemaVersion: "D14ReusableSupportReport@1" as const,
      visibility: "internal" as const,
      execution,
      readiness: value.report,
      windowExecutions: value.receipts,
    };
  return { ...body, bindingHash: hash(body) };
}
function evaluateD14SupportExecution(
  request: D14ReadinessRequest,
  reader: CompactArtifactReader,
  rawSelection: unknown,
  execution?: { maximumObservedNodes: number },
) {
  const receipts: Array<{
    turn: number;
    receipt: ReturnType<typeof evaluateReusableSeededPolicy>["execution"];
  }> = [];
  const { selection, setup, eventBindings } = prepareD14SupportReadiness(
      request,
      reader,
      rawSelection,
    ),
    sampling = selection.sampling;
  const windows = setup.turns.map((turn) => {
    let compilerOperations = 0,
      trials = 0;
    const { create, initial } = createD14SampledWindowFactory(
      setup,
      request,
      reader,
      sampling,
      turn,
      () => {
        if (++compilerOperations > sampling.budget.perWindowMaximumCompilerOperations)
          throw new Error("D-14 support aggregate compiler budget exceeded; no partial report");
      },
      selection.supportScenarios,
      selection.schemaVersion === "D14SupportSelection@19" ||
        selection.schemaVersion === "D14SupportSelection@6" ||
        selection.schemaVersion === "D14SupportSelection@7" ||
        selection.schemaVersion === "D14SupportSelection@8" ||
        selection.schemaVersion === "D14SupportSelection@9" ||
        selection.schemaVersion === "D14SupportSelection@10" ||
        selection.schemaVersion === "D14SupportSelection@11" ||
        selection.schemaVersion === "D14SupportSelection@12" ||
        selection.schemaVersion === "D14SupportSelection@13" ||
        selection.schemaVersion === "D14SupportSelection@14" ||
        selection.schemaVersion === "D14SupportSelection@15" ||
        selection.schemaVersion === "D14SupportSelection@16" ||
        selection.schemaVersion === "D14SupportSelection@17" ||
        selection.schemaVersion === "D14SupportSelection@18"
        ? selection.recoveryModel
        : undefined,
      selection.schemaVersion === "D14SupportSelection@19" ||
        selection.schemaVersion === "D14SupportSelection@7" ||
        selection.schemaVersion === "D14SupportSelection@8" ||
        selection.schemaVersion === "D14SupportSelection@9" ||
        selection.schemaVersion === "D14SupportSelection@10" ||
        selection.schemaVersion === "D14SupportSelection@11" ||
        selection.schemaVersion === "D14SupportSelection@12" ||
        selection.schemaVersion === "D14SupportSelection@13" ||
        selection.schemaVersion === "D14SupportSelection@14" ||
        selection.schemaVersion === "D14SupportSelection@15" ||
        selection.schemaVersion === "D14SupportSelection@16" ||
        selection.schemaVersion === "D14SupportSelection@17" ||
        selection.schemaVersion === "D14SupportSelection@18"
        ? selection.sharedSupportModel
        : undefined,
    );
    const samplingRequest = {
        schemaVersion: "SeededPolicyEvaluationInput@2",
        modelHash: initial.modelHash,
        policyHash: initial.policyHash,
        seed: sampling.seed,
        sampleCount: sampling.sampleCount,
        confidenceLevel: sampling.confidenceLevel,
        intervalMethod: sampling.intervalMethod,
        routeIds: initial.routeIds,
        objectiveRouteIds: initial.objectiveRouteIds,
        budget: { maximumTransitions: sampling.budget.perWindowMaximumTransitions },
      },
      kernelFactory = () => (trials++ ? create() : initial);
    const reused = execution
      ? evaluateReusableSeededPolicy(samplingRequest, kernelFactory, execution)
      : null;
    const estimate = reused?.estimate ?? evaluateSeededPolicy(samplingRequest, kernelFactory);
    if (reused) receipts.push({ turn, receipt: reused.execution });
    return {
      turn,
      estimate,
      sourceModelHash: initial.modelHash,
      compilerOperations,
      programHashes: initial.programHashes,
    };
  });
  const report = conditionalSupportReadinessSchema.parse({
    schemaVersion:
      selection.schemaVersion === "D14SupportSelection@19"
        ? "ConditionalSupportReadiness@19"
        : selection.schemaVersion === "D14SupportSelection@18"
          ? "ConditionalSupportReadiness@18"
          : selection.schemaVersion === "D14SupportSelection@17"
            ? "ConditionalSupportReadiness@17"
            : selection.schemaVersion === "D14SupportSelection@16"
              ? "ConditionalSupportReadiness@16"
              : selection.schemaVersion === "D14SupportSelection@15"
                ? "ConditionalSupportReadiness@15"
                : selection.schemaVersion === "D14SupportSelection@14"
                  ? "ConditionalSupportReadiness@14"
                  : selection.schemaVersion === "D14SupportSelection@13"
                    ? "ConditionalSupportReadiness@13"
                    : selection.schemaVersion === "D14SupportSelection@12"
                      ? "ConditionalSupportReadiness@12"
                      : selection.schemaVersion === "D14SupportSelection@11"
                        ? "ConditionalSupportReadiness@11"
                        : selection.schemaVersion === "D14SupportSelection@10"
                          ? "ConditionalSupportReadiness@10"
                          : selection.schemaVersion === "D14SupportSelection@9"
                            ? "ConditionalSupportReadiness@9"
                            : selection.schemaVersion === "D14SupportSelection@8"
                              ? "ConditionalSupportReadiness@8"
                              : selection.schemaVersion === "D14SupportSelection@7"
                                ? "ConditionalSupportReadiness@7"
                                : selection.schemaVersion === "D14SupportSelection@6"
                                  ? "ConditionalSupportReadiness@6"
                                  : selection.schemaVersion === "D14SupportSelection@5"
                                    ? "ConditionalSupportReadiness@5"
                                    : selection.schemaVersion === "D14SupportSelection@4"
                                      ? "ConditionalSupportReadiness@4"
                                      : selection.schemaVersion === "D14SupportSelection@3"
                                        ? "ConditionalSupportReadiness@3"
                                        : selection.schemaVersion === "D14SupportSelection@2"
                                          ? "ConditionalSupportReadiness@2"
                                          : "ConditionalSupportReadiness@1",
    nodeVersion:
      selection.schemaVersion === "D14SupportSelection@19"
        ? "2.71.0"
        : selection.schemaVersion === "D14SupportSelection@18"
          ? "2.65.0"
          : selection.schemaVersion === "D14SupportSelection@17"
            ? "2.62.0"
            : selection.schemaVersion === "D14SupportSelection@16"
              ? "2.59.0"
              : selection.schemaVersion === "D14SupportSelection@15"
                ? "2.55.0"
                : selection.schemaVersion === "D14SupportSelection@14"
                  ? "2.51.0"
                  : selection.schemaVersion === "D14SupportSelection@13"
                    ? "2.47.0"
                    : selection.schemaVersion === "D14SupportSelection@12"
                      ? "2.44.0"
                      : selection.schemaVersion === "D14SupportSelection@11"
                        ? "2.41.0"
                        : selection.schemaVersion === "D14SupportSelection@10"
                          ? "2.38.0"
                          : selection.schemaVersion === "D14SupportSelection@9"
                            ? "2.36.0"
                            : selection.schemaVersion === "D14SupportSelection@8"
                              ? "2.26.0"
                              : selection.schemaVersion === "D14SupportSelection@7"
                                ? "2.23.0"
                                : selection.schemaVersion === "D14SupportSelection@6"
                                  ? "2.21.0"
                                  : selection.schemaVersion === "D14SupportSelection@5"
                                    ? "2.19.0"
                                    : selection.schemaVersion === "D14SupportSelection@4"
                                      ? "2.16.0"
                                      : selection.schemaVersion === "D14SupportSelection@3"
                                        ? "2.13.0"
                                        : selection.schemaVersion === "D14SupportSelection@2"
                                          ? "2.10.0"
                                          : "2.7.0",
    visibility: "internal",
    scope: "accepted-starting-frame-with-declared-single-threat",
    snapshotHash: request.basic.snapshot.contentHash,
    ledgerHash: hash(request.ledger),
    knownComboInputHash: hash(request.knownComboInput),
    inputHash: hashD14SupportInput(request, selection),
    selection,
    rules: setup.rules,
    actionCatalog: setup.actionCatalog,
    eventBindings,
    windows,
    limitations: [
      "This conditional model declares one threat; it does not estimate opposing interference frequency, route execution or real-game win probability.",
      "Startup and support share arrival, physical cards, colored mana, life and source readiness under one observed policy.",
      "Recovery removes the declared battlefield component, resolves a bound recovery and reserves startup again; return to hand alone does not restore a battlefield slot.",
      "Only declared mana/access/permission actions are simulated; unsupported support rules fail instead of silently producing zero.",
      "Sampling intervals omit policy and model simplification gaps, which remain unquantified. Mandatory unsupported mechanisms still require implementation.",
    ],
  });
  return { report, receipts };
}

export const D14_RANKED_READINESS_POLICY = Object.freeze({
  ...D14_DYNAMIC_TUTOR_READINESS_POLICY,
  version: "D14SampledReadinessPolicy@10",
  observedPolicy: SOURCE_RANKED_DYNAMIC_TUTOR_OBSERVED_POLICY,
  policyEvaluation: "deferred-observed-ranking@1",
});
export const D14_RANKED_SUPPORT_POLICY = Object.freeze({
  ...D14_DYNAMIC_TUTOR_SUPPORT_POLICY,
  version: "D14ComponentSupportPolicy@4",
  readiness: D14_RANKED_READINESS_POLICY,
  observedPolicy: SOURCE_RANKED_DYNAMIC_TUTOR_OBSERVED_POLICY,
});

export const D14_DEMANDED_READINESS_POLICY = Object.freeze({
  ...D14_RANKED_READINESS_POLICY,
  version: "D14SampledReadinessPolicy@11",
  budgetPlanning: POLICY_SAMPLING_BUDGET_POLICY,
  chanceClassPolicy: "explicit-predicates-only-without-selected-dynamic-source",
  observedPolicy: SOURCE_DEMANDED_DYNAMIC_TUTOR_OBSERVED_POLICY,
  policyEvaluation: "sampled-chance-demand@1",
});
export const D14_DEMANDED_SUPPORT_POLICY = Object.freeze({
  ...D14_RANKED_SUPPORT_POLICY,
  version: "D14ComponentSupportPolicy@5",
  readiness: D14_DEMANDED_READINESS_POLICY,
  observedPolicy: SOURCE_DEMANDED_DYNAMIC_TUTOR_OBSERVED_POLICY,
});

export const D14_ADDITIONAL_READINESS_POLICY = Object.freeze({
  ...D14_DEMANDED_READINESS_POLICY,
  version: "D14SampledReadinessPolicy@12",
  observedPolicy: SOURCE_ADDITIONAL_TUTOR_OBSERVED_POLICY,
  ordinaryTutorPolicy: BOUND_TUTOR_STATE_V3_POLICY,
  additionalTutorPolicy: BOUND_ADDITIONAL_TUTOR_POLICY,
  sourceProjection:
    "first-supported-bound-search-per-oracle-with-actual-casting-sacrifice-and-eligible-body-deployment",
});
export const D14_ADDITIONAL_SUPPORT_POLICY = Object.freeze({
  ...D14_DEMANDED_SUPPORT_POLICY,
  version: "D14ComponentSupportPolicy@6",
  physicalSupport: PHYSICAL_COMPONENT_ADDITIONAL_SUPPORT_POLICY,
  physicalRecovery: PHYSICAL_COMPONENT_ADDITIONAL_RECOVERY_POLICY,
  readiness: D14_ADDITIONAL_READINESS_POLICY,
  observedPolicy: SOURCE_ADDITIONAL_TUTOR_OBSERVED_POLICY,
});
export function prepareD14AdditionalTutorReadiness(
  request: D14ReadinessRequest,
  reader: CompactArtifactReader,
) {
  const base = prepareD14DynamicTutorReadiness(request, reader),
    rows: ComponentActionCatalog = [],
    additionalTutorSources: Array<{ physicalId: string; definitionId: string }> = [],
    tutorSources: Array<{ physicalId: string; definitionId: string }> = [],
    selected = new Set<string>(),
    replaced = new Set<string>(),
    occupied = new Set(
      [
        ...base.manaSources,
        ...base.sources,
        ...base.permissionSources,
        ...base.permanentTutorSources,
        ...base.dynamicTutorSources,
        ...base.componentSources,
      ].map((s) => s.physicalId),
    );
  for (const card of base.basic.intrinsicCapabilities.cards)
    for (const [index, ability] of card.profile.abilities.entries()) {
      if (
        !("instructions" in ability) ||
        !ability.instructions.some((i) => ("operation" in i ? i.operation : "") === "search")
      )
        continue;
      const binding = card.abilities.find((b) => b.pointer === "/abilities/" + index)!,
        ref = { oracleId: card.oracleId, definitionId: binding.definitionId },
        additional = compileBoundAdditionalCostTutorProgram(base.basic, ref),
        ordinary = compileBoundTutorProgramV3(base.basic, ref);
      if (!additional.supported && !ordinary.supported) continue;
      const physical = base.cards.filter((c) => c.oracleId === card.oracleId),
        available =
          base.facts.get(card.oracleId)!.zone !== "command" &&
          !selected.has(card.oracleId) &&
          physical.every((c) => !occupied.has(c.physicalId));
      const program = additional.supported
        ? additional.program
        : ordinary.supported
          ? ordinary.program
          : null;
      if (!program) throw Error("Missing selected tutor program");
      replaced.add(binding.definitionId);
      rows.push({
        useId: "tutor:" + binding.definitionId,
        oracleId: card.oracleId,
        definitionId: binding.definitionId,
        faceIndex: ability.origin.faceIndex,
        kind: "tutor",
        status: "supported",
        selectedForExecution: available,
        reason: available ? null : "declined-source-region-or-alternate-tutor-mode",
        programHash: hash(program),
      });
      if (available) {
        selected.add(card.oracleId);
        for (const c of physical)
          (additional.supported ? additionalTutorSources : tutorSources).push({
            physicalId: c.physicalId,
            definitionId: binding.definitionId,
          });
      }
    }
  if (
    base.tutorSources.some(
      (s) =>
        !tutorSources.some(
          (t) => t.physicalId === s.physicalId && t.definitionId === s.definitionId,
        ),
    )
  )
    throw Error("New tutor projection dropped a previously supported source");
  const componentSources = [...base.componentSources],
    used = new Set(
      [...occupied, ...tutorSources, ...additionalTutorSources].map((s) =>
        typeof s === "string" ? s : s.physicalId,
      ),
    );
  if (additionalTutorSources.length)
    for (const c of base.cards) {
      if (
        used.has(c.physicalId) ||
        !base.facts.get(c.oracleId)!.faces[0].cardTypes.includes("Creature")
      )
        continue;
      const compiled = compileBoundComponentProgram(base.basic, {
        oracleId: c.oracleId,
        faceIndex: 0,
      });
      if (!compiled.supported) continue;
      componentSources.push({ physicalId: c.physicalId, faceIndex: 0 });
      used.add(c.physicalId);
      rows.push({
        useId: "component:" + c.oracleId + ":face:0",
        oracleId: c.oracleId,
        definitionId: null,
        faceIndex: 0,
        kind: "component",
        status: "supported",
        selectedForExecution: true,
        reason: null,
        programHash: compiled.program.programHash,
      });
    }
  const componentIds = new Set(rows.filter((r) => r.kind === "component").map((r) => r.useId));
  return {
    ...base,
    tutorSources,
    additionalTutorSources,
    componentSources,
    actionCatalog: [
      ...base.actionCatalog.filter(
        (r) => !replaced.has(r.definitionId ?? "") && !componentIds.has(r.useId),
      ),
      ...rows,
    ],
  };
}

export const D14_SELECTION_READINESS_POLICY = Object.freeze({
  ...D14_ADDITIONAL_READINESS_POLICY,
  version: "D14SampledReadinessPolicy@13",
  observedPolicy: SOURCE_SELECTION_OBSERVED_POLICY,
  selectionAccess: BOUND_SELECTION_ACCESS_POLICY,
  sourceProjection: "one-whole-bound-selection-face-per-physical-source",
  chanceClassPolicy: "oracle-identities-for-position-sensitive-selection",
});
export const D14_SELECTION_SUPPORT_POLICY = Object.freeze({
  ...D14_ADDITIONAL_SUPPORT_POLICY,
  version: "D14ComponentSupportPolicy@7",
  readiness: D14_SELECTION_READINESS_POLICY,
  observedPolicy: SOURCE_SELECTION_OBSERVED_POLICY,
});
export function prepareD14SelectionReadiness(
  request: D14ReadinessRequest,
  reader: CompactArtifactReader,
) {
  const base = prepareD14AdditionalTutorReadiness(request, reader),
    rows: ComponentActionCatalog = [],
    selectionSources: Array<{ physicalId: string; definitionId: string }> = [],
    selected = new Map<string, number>(),
    occupied = new Set(
      [
        ...base.manaSources,
        ...base.permissionSources,
        ...base.tutorSources,
        ...base.permanentTutorSources,
        ...base.dynamicTutorSources,
        ...base.additionalTutorSources,
        ...base.componentSources,
      ].map((s) => s.physicalId),
    );
  for (const card of base.basic.intrinsicCapabilities.cards)
    for (const [index, ability] of card.profile.abilities.entries()) {
      if (
        !("instructions" in ability) ||
        !ability.instructions.some(
          (i) => "operation" in i && ["scry", "surveil", "look-select"].includes(i.operation),
        )
      )
        continue;
      const binding = card.abilities.find((b) => b.pointer === "/abilities/" + index);
      if (!binding) throw Error("Unbound selection source");
      const compiled = compileBoundSelectionAccessProgram(base.basic, {
          oracleId: card.oracleId,
          definitionId: binding.definitionId,
        }),
        physical = base.cards.filter((c) => c.oracleId === card.oracleId),
        available =
          compiled.supported &&
          base.facts.get(card.oracleId)!.zone !== "command" &&
          !selected.has(card.oracleId) &&
          physical.every((c) => !occupied.has(c.physicalId));
      rows.push({
        useId: "selection:" + binding.definitionId,
        oracleId: card.oracleId,
        definitionId: binding.definitionId,
        faceIndex: ability.origin.faceIndex,
        kind: "access",
        status: compiled.supported ? "supported" : "unsupported",
        selectedForExecution: available,
        reason: compiled.supported
          ? available
            ? null
            : "declined-source-region-overlap-or-alternate-selection-mode"
          : compiled.reason,
        programHash: compiled.supported ? hash(compiled.program) : null,
      });
      if (available) {
        selected.set(card.oracleId, ability.origin.faceIndex);
        for (const c of physical)
          selectionSources.push({ physicalId: c.physicalId, definitionId: binding.definitionId });
      }
    }
  const selectedIds = new Set(selectionSources.map((s) => s.physicalId));
  return {
    ...base,
    sources: base.sources.filter((s) => !selectedIds.has(s.physicalId)),
    selectionSources,
    actionCatalog: [
      ...base.actionCatalog.filter(
        (r) => r.kind !== "access" || selected.get(r.oracleId) !== r.faceIndex,
      ),
      ...rows,
    ],
  };
}

export const D14_MODAL_SELECTION_READINESS_POLICY = Object.freeze({
  ...D14_SELECTION_READINESS_POLICY,
  version: "D14SampledReadinessPolicy@14",
  observedPolicy: SOURCE_MODAL_SELECTION_OBSERVED_POLICY,
  selectionAccess: BOUND_MODAL_SELECTION_POLICY,
  scope: "declared-access-mode-pair-outside-modes-uncredited",
});
export const D14_MODAL_SELECTION_SUPPORT_POLICY = Object.freeze({
  ...D14_SELECTION_SUPPORT_POLICY,
  version: "D14ComponentSupportPolicy@8",
  readiness: D14_MODAL_SELECTION_READINESS_POLICY,
  observedPolicy: SOURCE_MODAL_SELECTION_OBSERVED_POLICY,
});
export function prepareD14ModalSelectionReadiness(
  request: D14ReadinessRequest,
  reader: CompactArtifactReader,
) {
  const base = prepareD14AdditionalTutorReadiness(request, reader),
    rows: ComponentActionCatalog = [],
    selectionSources: Array<{ physicalId: string; definitionId: string }> = [],
    selected = new Map<string, number>(),
    occupied = new Set(
      [
        ...base.manaSources,
        ...base.permissionSources,
        ...base.tutorSources,
        ...base.permanentTutorSources,
        ...base.dynamicTutorSources,
        ...base.additionalTutorSources,
        ...base.componentSources,
      ].map((s) => s.physicalId),
    );
  for (const card of base.basic.intrinsicCapabilities.cards)
    for (const [index, ability] of card.profile.abilities.entries()) {
      if (
        !("instructions" in ability) ||
        !ability.instructions.some(
          (i) => "operation" in i && ["scry", "surveil", "look-select"].includes(i.operation),
        )
      )
        continue;
      const binding = card.abilities.find((b) => b.pointer === "/abilities/" + index);
      if (!binding) throw Error("Unbound selection source");
      const compiled = compileBoundSelectionAccessProgramV2(base.basic, {
          oracleId: card.oracleId,
          definitionId: binding.definitionId,
        }),
        physical = base.cards.filter((c) => c.oracleId === card.oracleId),
        available =
          compiled.supported &&
          base.facts.get(card.oracleId)!.zone !== "command" &&
          !selected.has(card.oracleId) &&
          physical.every((c) => !occupied.has(c.physicalId));
      rows.push({
        useId: "selection:" + binding.definitionId,
        oracleId: card.oracleId,
        definitionId: binding.definitionId,
        faceIndex: ability.origin.faceIndex,
        kind: "access",
        status: compiled.supported ? "supported" : "unsupported",
        selectedForExecution: available,
        reason: compiled.supported
          ? available
            ? compiled.program.schemaVersion === "BoundSelectionAccessProgram@2"
              ? "declared-access-pair-other-modes-uncredited"
              : null
            : "declined-source-region-overlap-or-alternate-selection-mode"
          : compiled.reason,
        programHash: compiled.supported ? hash(compiled.program) : null,
      });
      if (available) {
        selected.set(card.oracleId, ability.origin.faceIndex);
        for (const c of physical)
          selectionSources.push({ physicalId: c.physicalId, definitionId: binding.definitionId });
      }
    }
  const selectedIds = new Set(selectionSources.map((s) => s.physicalId));
  return {
    ...base,
    sources: base.sources.filter((s) => !selectedIds.has(s.physicalId)),
    selectionSources,
    actionCatalog: [
      ...base.actionCatalog.filter(
        (r) => r.kind !== "access" || selected.get(r.oracleId) !== r.faceIndex,
      ),
      ...rows,
    ],
  };
}

export const D14_SCHEDULED_DRAW_READINESS_POLICY = Object.freeze({
  ...D14_MODAL_SELECTION_READINESS_POLICY,
  version: "D14SampledReadinessPolicy@15",
  observedPolicy: SOURCE_SCHEDULED_DRAW_OBSERVED_POLICY,
  scheduledDraw: BOUND_SCHEDULED_DRAW_POLICY,
  scope: "declared-ordinary-turn-scheduled-sources-actual-payment",
});
export const D14_SCHEDULED_DRAW_SUPPORT_POLICY = Object.freeze({
  ...D14_MODAL_SELECTION_SUPPORT_POLICY,
  version: "D14ComponentSupportPolicy@9",
  readiness: D14_SCHEDULED_DRAW_READINESS_POLICY,
  observedPolicy: SOURCE_SCHEDULED_DRAW_OBSERVED_POLICY,
});
export function prepareD14ScheduledDrawReadiness(
  request: D14ReadinessRequest,
  reader: CompactArtifactReader,
) {
  const base = prepareD14ModalSelectionReadiness(request, reader),
    rows: ComponentActionCatalog = [],
    scheduledSources: Array<{ physicalId: string; definitionId: string }> = [],
    selected = new Set<string>(),
    occupied = new Set(
      [
        ...base.manaSources,
        ...base.permissionSources,
        ...base.tutorSources,
        ...base.permanentTutorSources,
        ...base.dynamicTutorSources,
        ...base.additionalTutorSources,
        ...base.componentSources,
        ...base.selectionSources,
      ].map((s) => s.physicalId),
    );
  for (const card of base.basic.intrinsicCapabilities.cards)
    for (const [index, ability] of card.profile.abilities.entries()) {
      if (
        ability.kind !== "triggered" ||
        !("instructions" in ability) ||
        !ability.instructions.some((i) => "operation" in i && i.operation === "draw")
      )
        continue;
      const binding = card.abilities.find((b) => b.pointer === "/abilities/" + index);
      if (!binding) throw Error("Unbound scheduled draw source");
      const compiled = compileBoundScheduledDrawProgram(base.basic, {
          oracleId: card.oracleId,
          definitionId: binding.definitionId,
        }),
        physical = base.cards.filter((c) => c.oracleId === card.oracleId),
        available =
          compiled.supported &&
          base.facts.get(card.oracleId)!.zone !== "command" &&
          !selected.has(card.oracleId) &&
          physical.every((c) => !occupied.has(c.physicalId));
      rows.push({
        useId: "scheduled:" + binding.definitionId,
        oracleId: card.oracleId,
        definitionId: binding.definitionId,
        faceIndex: ability.origin.faceIndex,
        kind: "access",
        status: compiled.supported ? "supported" : "unsupported",
        selectedForExecution: available,
        reason: compiled.supported
          ? available
            ? compiled.program.modal
              ? "declared-draw-mode-other-modes-uncredited"
              : null
            : "declined-source-region-overlap-or-alternate-scheduled-mode"
          : compiled.reason,
        programHash: compiled.supported ? hash(compiled.program) : null,
      });
      if (available) {
        selected.add(card.oracleId);
        for (const c of physical)
          scheduledSources.push({ physicalId: c.physicalId, definitionId: binding.definitionId });
      }
    }
  const physicalIds = new Set(scheduledSources.map((s) => s.physicalId));
  return {
    ...base,
    sources: base.sources.filter((s) => !physicalIds.has(s.physicalId)),
    scheduledSources,
    actionCatalog: [
      ...base.actionCatalog.filter((r) => r.kind !== "access" || !selected.has(r.oracleId)),
      ...rows,
    ],
  };
}

export const D14_ATTACHMENT_DRAW_READINESS_POLICY = Object.freeze({
  ...D14_SCHEDULED_DRAW_READINESS_POLICY,
  version: "D14SampledReadinessPolicy@16",
  observedPolicy: SOURCE_ATTACHMENT_DRAW_OBSERVED_POLICY,
  attachmentDraw: BOUND_ATTACHMENT_DRAW_POLICY,
  scope: "declared-equipment-deployment-equip-supported-fuel-death-draw",
});
export const D14_ATTACHMENT_DRAW_SUPPORT_POLICY = Object.freeze({
  ...D14_SCHEDULED_DRAW_SUPPORT_POLICY,
  version: "D14ComponentSupportPolicy@10",
  readiness: D14_ATTACHMENT_DRAW_READINESS_POLICY,
  observedPolicy: SOURCE_ATTACHMENT_DRAW_OBSERVED_POLICY,
});
export function prepareD14AttachmentDrawReadiness(
  request: D14ReadinessRequest,
  reader: CompactArtifactReader,
) {
  const base = prepareD14ScheduledDrawReadiness(request, reader),
    rows: ComponentActionCatalog = [],
    attachmentSources: Array<{ physicalId: string; definitionId: string }> = [],
    selected = new Set<string>(),
    occupied = new Set(
      [
        ...base.manaSources,
        ...base.permissionSources,
        ...base.tutorSources,
        ...base.permanentTutorSources,
        ...base.dynamicTutorSources,
        ...base.additionalTutorSources,
        ...base.componentSources,
        ...base.selectionSources,
        ...base.scheduledSources,
      ].map((s) => s.physicalId),
    );
  for (const card of base.basic.intrinsicCapabilities.cards)
    for (const [index, ability] of card.profile.abilities.entries()) {
      if (
        ability.kind !== "triggered" ||
        !("instructions" in ability) ||
        !ability.instructions.some((i) => "operation" in i && i.operation === "draw") ||
        !base.facts
          .get(card.oracleId)!
          .faces[ability.origin.faceIndex].subtypes.includes("Equipment")
      )
        continue;
      const binding = card.abilities.find((b) => b.pointer === "/abilities/" + index);
      if (!binding) throw Error("Unbound attachment draw source");
      const compiled = compileBoundAttachmentDrawProgram(base.basic, {
          oracleId: card.oracleId,
          definitionId: binding.definitionId,
        }),
        physical = base.cards.filter((c) => c.oracleId === card.oracleId),
        available =
          compiled.supported &&
          !selected.has(card.oracleId) &&
          physical.every((c) => !occupied.has(c.physicalId));
      rows.push({
        useId: "attachment:" + binding.definitionId,
        oracleId: card.oracleId,
        definitionId: binding.definitionId,
        faceIndex: ability.origin.faceIndex,
        kind: "access",
        status: compiled.supported ? "supported" : "unsupported",
        selectedForExecution: available,
        reason: compiled.supported
          ? available
            ? null
            : "declined-overlapping-equipment-lifecycle"
          : compiled.reason,
        programHash: compiled.supported ? compiled.program.programHash : null,
      });
      if (available) {
        selected.add(card.oracleId);
        for (const c of physical)
          attachmentSources.push({ physicalId: c.physicalId, definitionId: binding.definitionId });
      }
    }
  const physicalIds = new Set(attachmentSources.map((s) => s.physicalId));
  return {
    ...base,
    sources: base.sources.filter((s) => !physicalIds.has(s.physicalId)),
    attachmentSources,
    actionCatalog: [
      ...base.actionCatalog.filter((r) => r.kind !== "access" || !selected.has(r.oracleId)),
      ...rows,
    ],
  };
}

export const D14_EQUIPMENT_PROTECTION_READINESS_POLICY = Object.freeze({
  ...D14_ATTACHMENT_DRAW_READINESS_POLICY,
  version: "D14SampledReadinessPolicy@17",
  observedPolicy: SOURCE_EQUIPMENT_PROTECTION_OBSERVED_POLICY,
  equipmentProtection: BOUND_EQUIPMENT_PROTECTION_POLICY,
  scope: "paid-physical-equipment-target-startup-coverage-with-bound-haste",
});
export const D14_EQUIPMENT_PROTECTION_SUPPORT_POLICY = Object.freeze({
  ...D14_ATTACHMENT_DRAW_SUPPORT_POLICY,
  version: "D14ComponentSupportPolicy@11",
  targetedCounterProtection: BOUND_TARGETED_COUNTER_PROTECTION_POLICY,
  readiness: D14_EQUIPMENT_PROTECTION_READINESS_POLICY,
  observedPolicy: SOURCE_EQUIPMENT_PROTECTION_OBSERVED_POLICY,
});
export function prepareD14EquipmentProtectionReadiness(
  request: D14ReadinessRequest,
  reader: CompactArtifactReader,
) {
  const base = prepareD14AttachmentDrawReadiness(request, reader),
    equipmentProtectionSources: Array<{ physicalId: string; definitionId: string }> = [],
    rows: ComponentActionCatalog = [],
    selected = new Set<string>(),
    occupied = new Set(
      [
        ...base.manaSources,
        ...base.permissionSources,
        ...base.tutorSources,
        ...base.permanentTutorSources,
        ...base.dynamicTutorSources,
        ...base.additionalTutorSources,
        ...base.selectionSources,
        ...base.scheduledSources,
        ...base.attachmentSources,
      ].map((s) => s.physicalId),
    );
  for (const card of base.basic.intrinsicCapabilities.cards) {
    const fact = base.facts.get(card.oracleId)!;
    if (fact.faces.length !== 1 || !fact.faces[0].subtypes.includes("Equipment")) continue;
    for (const binding of card.abilities) {
      const ability = card.profile.abilities[Number(binding.pointer.split("/")[2])];
      if (ability.kind !== "static") continue;
      const bound = bindAccessSource(base.basic, {
        oracleId: card.oracleId,
        definitionId: binding.definitionId,
      });
      for (const b of card.abilities) bound.bind(b.pointer);
      if (
        bound.source.face.abilityLines.map((l) => l.text).join("\n") !==
          bound.source.face.oracleText ||
        bound.source.face.abilityLines.some((l) => l.text !== l.evidence.excerpt)
      )
        throw Error("Equipment source printed evidence binding mismatch");
      let program: ReturnType<typeof compileBoundEquipmentProtectionProgram> | null = null,
        reason: string | null = null;
      try {
        program = compileBoundEquipmentProtectionProgram(
          base.basic,
          { oracleId: card.oracleId, definitionId: binding.definitionId },
          { reader, reference: base.rules },
        );
      } catch (error) {
        reason = error instanceof Error ? error.message : String(error);
      }
      const physical = base.cards.filter((c) => c.oracleId === card.oracleId),
        available = Boolean(
          program &&
          !selected.has(card.oracleId) &&
          physical.every((c) => !occupied.has(c.physicalId)),
        );
      rows.push({
        useId: "equipment-protection:" + binding.definitionId,
        oracleId: card.oracleId,
        definitionId: binding.definitionId,
        faceIndex: ability.origin.faceIndex,
        kind: "component",
        status: program ? "supported" : "unsupported",
        selectedForExecution: available,
        reason: program
          ? available
            ? null
            : "declined-overlapping-equipment-protection-lifecycle"
          : reason,
        programHash: program?.programHash ?? null,
      });
      if (available) {
        selected.add(card.oracleId);
        for (const c of physical)
          equipmentProtectionSources.push({
            physicalId: c.physicalId,
            definitionId: binding.definitionId,
          });
      }
    }
  }
  const ids = new Set(equipmentProtectionSources.map((s) => s.physicalId));
  return {
    ...base,
    equipmentProtectionSources,
    componentSources: base.componentSources.filter((s) => !ids.has(s.physicalId)),
    sources: base.sources.filter((s) => !ids.has(s.physicalId)),
    actionCatalog: [...base.actionCatalog.filter((r) => !selected.has(r.oracleId)), ...rows],
  };
}

export const D14_TOP_SELECTION_READINESS_POLICY = Object.freeze({
  ...D14_EQUIPMENT_PROTECTION_READINESS_POLICY,
  version: "D14SampledReadinessPolicy@18",
  observedPolicy: SOURCE_TOP_SELECTION_OBSERVED_POLICY,
  topSelection: TOP_SELECTION_POLICY,
});
export const D14_TOP_SELECTION_SUPPORT_POLICY = Object.freeze({
  ...D14_EQUIPMENT_PROTECTION_SUPPORT_POLICY,
  version: "D14ComponentSupportPolicy@12",
  readiness: D14_TOP_SELECTION_READINESS_POLICY,
  observedPolicy: SOURCE_TOP_SELECTION_OBSERVED_POLICY,
});
export function prepareD14TopSelectionReadiness(
  request: D14ReadinessRequest,
  reader: CompactArtifactReader,
) {
  const base = prepareD14EquipmentProtectionReadiness(request, reader),
    topSelectionSources: Array<{ physicalId: string; definitionId: string }> = [],
    rows: typeof base.actionCatalog = [],
    selected = new Set<string>(),
    occupied = new Set(
      [
        ...base.manaSources,
        ...base.permissionSources,
        ...base.tutorSources,
        ...base.permanentTutorSources,
        ...base.componentSources,
        ...base.dynamicTutorSources,
        ...base.additionalTutorSources,
        ...base.selectionSources,
        ...base.scheduledSources,
        ...base.attachmentSources,
        ...base.equipmentProtectionSources,
      ].map((s) => s.physicalId),
    );
  for (const card of base.basic.intrinsicCapabilities.cards)
    for (const [index, ability] of card.profile.abilities.entries()) {
      if (
        ability.kind !== "spell" ||
        !("instructions" in ability) ||
        !ability.instructions.some(
          (i) => "operation" in i && ["look-select", "reveal-select"].includes(String(i.operation)),
        )
      )
        continue;
      const binding = card.abilities.find((b) => b.pointer === "/abilities/" + index);
      if (!binding) throw Error("Unbound top selection source");
      const result = compileBoundTopSelection(base.basic, {
          oracleId: card.oracleId,
          definitionId: binding.definitionId,
        }),
        copies = base.cards.filter((c) => c.oracleId === card.oracleId),
        available =
          result.supported &&
          base.facts.get(card.oracleId)!.zone !== "command" &&
          !selected.has(card.oracleId) &&
          copies.every((c) => !occupied.has(c.physicalId));
      rows.push({
        useId: "top-selection:" + binding.definitionId,
        oracleId: card.oracleId,
        definitionId: binding.definitionId,
        faceIndex: ability.origin.faceIndex,
        kind: "access",
        status: result.supported ? "supported" : "unsupported",
        selectedForExecution: available,
        reason: result.supported
          ? available
            ? null
            : "declined-overlapping-source-or-command-region"
          : result.reason,
        programHash: result.supported ? result.program.programHash : null,
      });
      if (available) {
        selected.add(card.oracleId);
        for (const c of copies)
          topSelectionSources.push({
            physicalId: c.physicalId,
            definitionId: binding.definitionId,
          });
      }
    }
  const ids = new Set(topSelectionSources.map((s) => s.physicalId));
  return {
    ...base,
    topSelectionSources,
    sources: base.sources.filter((s) => !ids.has(s.physicalId)),
    actionCatalog: [
      ...base.actionCatalog.filter((r) => r.kind !== "access" || !selected.has(r.oracleId)),
      ...rows,
    ],
  };
}
