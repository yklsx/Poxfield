import { compileBoundTopSelection } from "../../access/top-selection-access";
import {
  bindAccessSource,
  compileBoundTutorProgramV3,
  compileBoundPermanentTutorProgramV2,
  compileBoundComponentProgram,
  compileBoundPermanentTutorProgram,
  compileBoundTutorProgramV2,
  compileBoundTutorProgram,
} from "../../access/access-window";
import { compileBoundEquipmentProtectionProgram } from "../../access/equipment-protection";
import { compileBoundAttachmentDrawProgram } from "../../access/attachment-draw-access";
import { compileBoundScheduledDrawProgram } from "../../access/scheduled-draw-access";
import { compileBoundSelectionAccessProgramV2 } from "../../access/modal-selection-access";
import { compileBoundSelectionAccessProgram } from "../../access/selection-access";
import { compileBoundAdditionalCostTutorProgram } from "../../access/additional-cost-tutor";
import {
  compileBoundDynamicTutorProgram,
  compileBoundDynamicTutorEntryProgram,
  BOUND_DYNAMIC_TUTOR_EXECUTION_POLICY,
} from "../../access/dynamic-tutor";
import { createBoundManaExecutor } from "../../access/mana-window";
import { type ComponentActionCatalog, type TutorActionCatalog } from "../joint-window-contracts";
import {
  createComboStartingFrameExecutor,
  type ComboReadinessInput,
  compileComboReadiness,
  compileHandReadinessEvent,
} from "../../access/combo-readiness";
import { d14SupportSelectionSchema } from "../d14-sampled-contracts";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { type CompactArtifactReader } from "@/modules/data-foundation/semantics/compact-rules-reference";
import { prepareD14Windows, D14_WINDOW_POLICY } from "../d14-window-evaluation";
import {
  knownComboWindowInputSchema,
  type JointReadinessEvaluation,
} from "../d14-readiness-contracts";
import { D14_READINESS_POLICY, type D14ReadinessRequest } from "./readiness-policies";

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

export function projectD14StartingFrames<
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

export function needsDeployedCommander(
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

export function prepareComponentSupportSetup(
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
