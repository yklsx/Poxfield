import { enumerateTopSelectionChoices, type TopSelectionState } from "../top-selection-access";
import { type EquipmentProtectionState } from "../equipment-protection";
import { BOUND_ATTACHMENT_DRAW_POLICY, type AttachmentDrawState } from "../attachment-draw-access";
import {
  BOUND_SCHEDULED_DRAW_POLICY,
  type ScheduledDrawState,
  type ScheduledDrawStage,
} from "../scheduled-draw-access";
import {
  createBoundSelectionAccessExecutorV2,
  enumerateDeclaredModalSelectionChoices,
  BOUND_MODAL_SELECTION_POLICY,
  type ModalSelectionChoice,
  type ModalSelectionState,
} from "../modal-selection-access";
import {
  selectionLibraryView,
  normalizeSelectionLibraryKnowledge,
  resetSelectionLibraryKnowledge,
  enumerateBoundSelectionChoices,
  BOUND_SELECTION_ACCESS_POLICY,
  type BoundSelectionAccessProgram,
  type SelectionAccessState,
} from "../selection-access";
import {
  createBoundAdditionalCostTutorExecutor,
  BOUND_ADDITIONAL_TUTOR_POLICY,
} from "../additional-cost-tutor";
import {
  BOUND_TUTOR_STATE_V3_POLICY,
  BOUND_COMPONENT_DEPLOYMENT_POLICY,
  BOUND_PERMANENT_TUTOR_POLICY,
  BOUND_PERMANENT_TUTOR_V2_POLICY,
  type PermanentTutorState,
  executeBoundTutorUseV2,
  BOUND_TUTOR_STATE_V2_POLICY,
  executeBoundTutorUse,
  BOUND_TUTOR_STATE_POLICY,
  compileBoundAccessProgram,
  executeBoundAccessSequence,
  matchesAccessHandChoice,
  type AccessWindowState,
} from "../access-window";
import {
  executeResourceAccessGrantV2,
  executeResourceAccessGrant,
  RESOURCE_PERMISSION_PAYMENT_SEQUENCE_POLICY,
} from "../resource-permission-window";
import {
  reconcileDynamicTutorState,
  getDynamicTutorCharacteristics,
  BOUND_DYNAMIC_TUTOR_EXECUTION_POLICY,
  DYNAMIC_TUTOR_PROPOSAL_POLICY,
  type DynamicTutorState,
} from "../dynamic-tutor";
import { COMBO_STARTING_FRAME_POLICY, COMBO_REMAINING_FRAME_POLICY } from "../combo-readiness";
import {
  compileWindowPaymentProgress,
  compileWindowPaymentCheck,
  payWindowCosts,
  windowManaPaymentLowerBound,
} from "../../kernel/plan-window-state";
import { z } from "zod";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { type ManaWindowState } from "../mana-window";
import { maximalIntegerResourceIndices } from "../../kernel/resource-frontier";
import {
  id,
  count,
  ids,
  zones,
  inputSchema,
  type Basic,
  type Input,
  type Program,
  type PermissionState,
  type Node,
  type Action,
  type ScheduledClockState,
  type ManaProgram,
  type TurnContext,
  type PermissionTurn,
  SOURCE_PERMISSION_TRANSITION_POLICY,
  MANA_COLORS,
  RESOURCE_EQUIVALENCE_POLICY,
  type CompilerCapacityDiagnostic,
  SourceBoundAccessError,
  fail,
  unique,
  copy,
  manaBehavior,
  SOURCE_STARTING_FRAME_V2_OBSERVED_POLICY,
  PHYSICAL_RECOVERY_POLICY,
  PHYSICAL_SUPPORT_POLICY,
  SOURCE_RANKED_DYNAMIC_TUTOR_OBSERVED_POLICY,
  SOURCE_DEMANDED_DYNAMIC_TUTOR_OBSERVED_POLICY,
  PHYSICAL_COMPONENT_ADDITIONAL_SUPPORT_POLICY,
  PHYSICAL_COMPONENT_ADDITIONAL_RECOVERY_POLICY,
  SOURCE_ADDITIONAL_TUTOR_OBSERVED_POLICY,
  SOURCE_SELECTION_OBSERVED_POLICY,
  SOURCE_MODAL_SELECTION_OBSERVED_POLICY,
  SOURCE_SCHEDULED_DRAW_OBSERVED_POLICY,
  SOURCE_ATTACHMENT_DRAW_OBSERVED_POLICY,
  SOURCE_EQUIPMENT_PROTECTION_OBSERVED_POLICY,
  PHYSICAL_COMPONENT_EQUIPMENT_SUPPORT_POLICY,
  SOURCE_TOP_SELECTION_OBSERVED_POLICY,
} from "./contracts-and-policies";

export function compileSourceBoundAccess(basic: Basic, raw: unknown) {
  const parsed = inputSchema.safeParse(raw);
  if (!parsed.success) fail(parsed.error.message);
  return compileAccess(basic, parsed.data);
}

export function compileAccess(
  basic: Basic,
  input: Input,
  turn?: TurnContext & Partial<PermissionTurn> & { onCompilerSpend?: () => void },
  deferred = false,
) {
  const dynamics = turn?.permanentTutors?.startingFrames?.components?.dynamic,
    lazyRanking = Boolean(dynamics?.policyEvaluation),
    chanceDemand = dynamics?.policyEvaluation === "sampled-chance-demand@1",
    additional = dynamics?.additionalTutors,
    selection = dynamics?.selectionAccess,
    modal = selection?.modal === true,
    topSelection = dynamics?.topSelection,
    selectionPolicy = topSelection
      ? SOURCE_TOP_SELECTION_OBSERVED_POLICY
      : dynamics?.equipmentProtection
        ? SOURCE_EQUIPMENT_PROTECTION_OBSERVED_POLICY
        : dynamics?.attachmentDraw
          ? SOURCE_ATTACHMENT_DRAW_OBSERVED_POLICY
          : dynamics?.scheduledDraw
            ? SOURCE_SCHEDULED_DRAW_OBSERVED_POLICY
            : modal
              ? SOURCE_MODAL_SELECTION_OBSERVED_POLICY
              : SOURCE_SELECTION_OBSERVED_POLICY,
    scheduled = dynamics?.scheduledDraw,
    attachment = dynamics?.attachmentDraw,
    equipment = dynamics?.equipmentProtection,
    predicateDynamicIdentity =
      chanceDemand &&
      !dynamics?.programs.size &&
      !additional?.programs.size &&
      turn?.permanentTutors?.startingFrames?.classPolicy === "source-predicate-classes@1";
  executeBoundAccessSequence(basic, input.state, []); // Reuse physical population/resource validation.
  unique(
    input.sources.map((source) => source.physicalId),
    "source physical identities",
  );
  unique(
    input.events.map((event) => event.eventId),
    "event identities",
  );
  unique(input.objectiveEventIds, "objective identities");
  if (input.objectiveEventIds.some((event) => !input.events.some((item) => item.eventId === event)))
    fail("Unknown objective event");
  const cards = new Map(input.state.cards.map((card) => [card.physicalId, card.oracleId]));
  const facts = new Map(basic.cardFacts.map((fact) => [fact.oracleId, fact]));
  const additionalExecutor = additional
    ? createBoundAdditionalCostTutorExecutor(
        basic,
        [...additional.programs.values()].map((p) => ({
          oracleId: p.oracleId,
          definitionId: p.definitionId,
        })),
        {
          ...turn!.rules!,
          permanentTutorSources: turn!.permanentTutors!.refs,
          componentSources: turn!.permanentTutors!.startingFrames!.components!.refs,
        },
      )
    : null;
  if (input.knownTopCount > input.state.library.length)
    fail("Known top exceeds the declared library");
  for (const event of input.events)
    for (const slot of event.slots) {
      unique(slot.physicalIds, "slot physical identities");
      if (slot.physicalIds.some((id) => !cards.has(id))) fail("Unknown slot physical identity");
      slot.physicalIds.sort();
    }
  for (const event of input.events) event.slots.sort((a, b) => hash(a).localeCompare(hash(b)));
  const programs = new Map<string, Program>();
  for (const source of input.sources) {
    const oracleId = cards.get(source.physicalId);
    if (!oracleId) fail("Unknown source physical identity");
    const selected = selection?.programs.get(source.physicalId),
      compiled = selected
        ? { supported: true as const, program: selected }
        : compileBoundAccessProgram(basic, { oracleId, definitionId: source.definitionId });
    if (!compiled.supported) fail("Unsupported source program: " + compiled.reason);
    programs.set(source.physicalId, compiled.program);
  }
  // A conservative per-phase demand bound counts EVERY possible one-shot cast,
  // every finite source activation alternative, and every event payment. It is
  // an overestimate: no supported phase can spend more of any mana type. This
  // permits an exact dominance prune of tap-only actions that add no spendable
  // resource; it does not drop a sacrifice or a zone-changing action.
  const phaseDemand = { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 };
  const declaredCosts: string[] = [];
  if (turn) {
    const costs = [
      ...programs.values(),
      ...(turn.permissionSources ? [...turn.permissionSources.values()] : []),
    ].map((program) => program.printedManaCost);
    for (const program of turn.manaPrograms.values()) {
      if (program.deploymentCost) costs.push(program.deploymentCost);
      for (const mode of program.modes) costs.push(...mode.costStrings);
    }
    if (additional) costs.push(...[...additional.programs.values()].map((p) => p.printedManaCost));
    costs.push(
      ...[...turn.eventCosts.values()].flat(),
      ...(turn.support?.costs ?? []),
      ...[...(turn.tutorSources?.values() ?? [])].map((program) => program.printedManaCost),
    );
    if (turn.permanentTutors)
      for (const program of turn.permanentTutors.programs.values())
        costs.push(program.deploymentCost, ...program.activationManaCosts);
    if (turn.permanentTutors?.startingFrames?.components)
      for (const program of turn.permanentTutors.startingFrames.components.programs.values())
        costs.push(program.deploymentCost);
    if (attachment)
      costs.push(
        ...[...attachment.programs.values()].flatMap((p) => [
          p.printedManaCost,
          ...p.equipManaCost,
        ]),
      );
    if (equipment)
      costs.push(
        ...[...equipment.programs.values()].flatMap((p) => [p.deploymentCost, ...p.equipCosts]),
      );
    if (scheduled) costs.push(...[...scheduled.programs.values()].map((p) => p.printedManaCost));
    declaredCosts.push(...costs);
    if (dynamics)
      for (const program of dynamics.programs.values())
        declaredCosts.push(
          program.castingCost.replaceAll("{X}", "{0}"),
          ...(program.activationCost ? [program.activationCost] : []),
        );
    for (const cost of costs)
      for (const symbol of cost.match(/\{[^}]+\}/g) ?? []) {
        const terms = symbol.slice(1, -1).split("/");
        for (const color of Object.keys(phaseDemand) as Array<keyof typeof phaseDemand>) {
          phaseDemand[color] += Math.max(
            ...terms.map((term) => (/^\d+$/.test(term) ? Number(term) : term === color ? 1 : 0)),
          );
          if (!Number.isSafeInteger(phaseDemand[color])) fail("Turn demand arithmetic overflow");
        }
      }
  }
  if (dynamics) for (const color of MANA_COLORS) phaseDemand[color] = Number.MAX_SAFE_INTEGER;
  const distinguishingColors = new Set<string>();
  if (turn?.resourceEquivalence)
    for (const cost of declaredCosts)
      for (const symbol of cost.match(/\{[^}]+\}/g) ?? []) {
        for (const term of symbol.slice(1, -1).split("/"))
          if (MANA_COLORS.includes(term as (typeof MANA_COLORS)[number]))
            distinguishingColors.add(term);
      }
  const manaEquivalence = (pool: AccessWindowState["mana"]) => ({
    fixed: Object.fromEntries(
      MANA_COLORS.filter((color) => distinguishingColors.has(color)).map((color) => [
        color,
        pool[color],
      ]),
    ),
    genericOnly: MANA_COLORS.filter((color) => !distinguishingColors.has(color)).reduce(
      (sum, color) => sum + pool[color],
      0,
    ),
  });
  function currentPhaseDemand(state: AccessWindowState) {
    // A hand-cast access program can reveal additional spenders this phase.
    // Keep the global overestimate in that case. Otherwise no supported action
    // can bring a library card into reach before the mana pool empties.
    if (
      !turn?.resourceEquivalence ||
      turn?.permanentTutors?.startingFrames?.components ||
      [...programs.keys()].some((source) => state.hand.includes(source))
    )
      return phaseDemand;
    const costs: string[] = [];
    for (const [source, program] of turn.manaPrograms) {
      if (!state.hand.includes(source) && !state.battlefield.includes(source)) continue;
      if (state.hand.includes(source) && program.deploymentCost) costs.push(program.deploymentCost);
      for (const mode of program.modes) costs.push(...mode.costStrings);
    }
    const accessible = new Set([
      ...state.hand,
      ...state.battlefield,
      ...state.graveyard,
      ...state.command,
      ...state.exile,
    ]);
    for (const event of input.events)
      if (event.slots.every((slot) => slot.physicalIds.some((source) => accessible.has(source)))) {
        costs.push(...turn.eventCosts.get(event.eventId)!);
      }
    const demand = { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 };
    for (const cost of costs)
      for (const symbol of cost.match(/\{[^}]+\}/g) ?? []) {
        const terms = symbol.slice(1, -1).split("/");
        for (const color of MANA_COLORS)
          demand[color] += Math.max(
            ...terms.map((term) => (/^\d+$/.test(term) ? Number(term) : term === color ? 1 : 0)),
          );
      }
    return demand;
  }
  const behavior = (program: ManaProgram) => {
    const result = manaBehavior(program);
    return turn?.resourceEquivalence
      ? {
          ...result,
          modes: result.modes.map((mode) => ({
            ...mode,
            production: [
              ...new Map(
                mode.production.map((pool) => [hash(manaEquivalence(pool)), manaEquivalence(pool)]),
              ).values(),
            ].sort((a, b) => hash(a).localeCompare(hash(b))),
          })),
        }
      : result;
  };
  const impossibleEvents = new Set<string>();
  if (turn?.resourceEquivalence) {
    // Overestimate every color that can ever be produced. Ignoring deployment
    // costs makes this conservative: absence still proves impossibility.
    const possible = new Set(MANA_COLORS.filter((color) => input.state.mana[color] > 0));
    for (const program of turn.manaPrograms.values())
      for (const mode of program.modes)
        for (const pool of mode.production) {
          for (const color of MANA_COLORS) if (pool[color] > 0) possible.add(color);
        }
    for (const [event, costs] of turn.eventCosts) {
      if (
        costs.some((cost) =>
          (cost.match(/\{[^}]+\}/g) ?? []).some((symbol) =>
            symbol
              .slice(1, -1)
              .split("/")
              .every((term) => {
                if (term === "P") return false;
                if (/^\d+$/.test(term)) return Number(term) > 0 && !possible.size;
                return (
                  MANA_COLORS.includes(term as (typeof MANA_COLORS)[number]) &&
                  !possible.has(term as (typeof MANA_COLORS)[number])
                );
              }),
          ),
        )
      )
        impossibleEvents.add(event);
    }
  }
  input.sources.sort((a, b) => a.physicalId.localeCompare(b.physicalId));
  input.events.sort((a, b) => a.eventId.localeCompare(b.eventId));
  input.objectiveEventIds.sort();
  const interchangeableRewards =
    new Set(
      input.events.map((event) =>
        hash({ slots: event.slots, costs: turn?.eventCosts.get(event.eventId) }),
      ),
    ).size === 1;
  input.state.cards.sort((a, b) => a.physicalId.localeCompare(b.physicalId));
  for (const zone of zones.filter((zone) => zone !== "library")) input.state[zone].sort();
  input.state.knownPhysicalIds = [
    ...new Set([
      ...input.state.knownPhysicalIds,
      ...input.state.hand,
      ...input.state.battlefield,
      ...input.state.graveyard,
      ...input.state.library.slice(0, input.knownTopCount),
      ...(turn?.resourceEquivalence ? input.state.command : []),
    ]),
  ].sort();
  const initialKnown = new Set(input.state.knownPhysicalIds);
  const selectors = input.sources.flatMap((source) =>
    programs.get(source.physicalId)!.instructions.flatMap((step) =>
      "selector" in step && step.selector
        ? [
            {
              selector: step.selector,
              sourceOracleId: programs.get(source.physicalId)!.source.oracleId,
              sourcePhysicalId: source.physicalId,
            },
          ]
        : [],
    ),
  );
  const zoneRiskProfiles = new Map(
    basic.intrinsicCapabilities.cards.map((card) => [
      card.oracleId,
      card.profile.abilities.some(
        (a) =>
          (a.kind === "static" || a.kind === "triggered") &&
          a.functionScope.kind === "zones" &&
          a.functionScope.zones.some((z) => z !== "battlefield" && z !== "stack"),
      )
        ? card.profileHash
        : null,
    ]),
  );
  const classes = new Map<string, string>();
  for (const [physicalId, oracleId] of cards) {
    const matches = selectors.map(({ selector, sourceOracleId, sourcePhysicalId }) => {
      const match = matchesAccessHandChoice(selector, facts.get(oracleId)!, {
        sourceOracleId,
        sourcePhysicalId,
        targetPhysicalId: physicalId,
      });
      if (match === null) fail("Unsupported hand selector in the declared population");
      return match;
    });
    // Equality of this signature is a bisimulation for the supported program:
    // same event membership, future source identity, selectors and prior observation.
    classes.set(
      physicalId,
      hash({
        source: programs.has(physicalId) ? physicalId : null,
        ...(attachment
          ? { attachmentSource: attachment.programs.has(physicalId) ? physicalId : null }
          : {}),
        ...(scheduled
          ? { scheduledSource: scheduled.programs.has(physicalId) ? physicalId : null }
          : {}),
        ...(dynamics
          ? {
              ...(predicateDynamicIdentity
                ? { outsideBattlefieldProfile: zoneRiskProfiles.get(oracleId) }
                : { dynamicOracleId: oracleId }),
              dynamicTutorSource: dynamics.programs.has(physicalId) ? physicalId : null,
              ...(additional
                ? { additionalTutorSource: additional.programs.has(physicalId) ? physicalId : null }
                : {}),
            }
          : {}),
        ...(turn?.permanentTutors?.startingFrames
          ? turn.permanentTutors.startingFrames.classPolicy === "source-predicate-classes@1"
            ? {
                startingFramePredicates: {
                  repeatedName: turn.permanentTutors.startingFrames.repeatedNames!.has(
                    facts.get(oracleId)!.faces.find((face) => face.faceIndex === 0)?.name ??
                      facts.get(oracleId)!.name,
                  )
                    ? (facts.get(oracleId)!.faces.find((face) => face.faceIndex === 0)?.name ??
                      facts.get(oracleId)!.name)
                    : null,
                  faceTypes: facts
                    .get(oracleId)!
                    .faces.map((face) =>
                      turn.permanentTutors!.startingFrames!.countTypes!.map((type) =>
                        face.cardTypes.includes(type),
                      ),
                    ),
                },
              }
            : { startingFrameOracleId: oracleId }
          : {}),
        slots: input.events.flatMap((event) =>
          event.slots.map((slot) => slot.physicalIds.includes(physicalId)),
        ),
        matches,
        initiallyKnown: initialKnown.has(physicalId),
        ...(equipment?.programs.has(physicalId) ? { equipmentPhysicalSource: physicalId } : {}),
        ...(turn?.support?.distinguished.has(physicalId) ? { supportPhysicalId: physicalId } : {}),
        ...(turn?.support?.paymentClasses
          ? { supportPaymentEligibility: turn.support.paymentClasses.get(physicalId) }
          : {}),
        ...(turn?.permanentTutors?.startingFrames?.components
          ? {
              componentSource: turn.permanentTutors.startingFrames.components.programs.has(
                physicalId,
              )
                ? physicalId
                : null,
            }
          : {}),
        ...(turn?.tutorSources
          ? {
              tutorSource: turn.tutorSources.has(physicalId) ? physicalId : null,
              tutorEligibility: [...turn.tutorSources.values()].map((program) =>
                program.candidateOracleIds.includes(oracleId),
              ),
            }
          : {}),
        ...(turn?.permanentTutors
          ? {
              permanentTutorSource: turn.permanentTutors.programs.has(physicalId)
                ? physicalId
                : null,
              permanentTutorTargets: [...turn.permanentTutors.programs.values()].map((program) =>
                program.candidateOracleIds.includes(oracleId),
              ),
              permanentTutorDiscard: [...turn.permanentTutors.programs.values()].map((program) =>
                program.discardCandidates.includes(oracleId),
              ),
            }
          : {}),
        ...(turn
          ? {
              manaBehavior: turn.manaPrograms.has(physicalId)
                ? behavior(turn.manaPrograms.get(physicalId)!)
                : null,
            }
          : {}),
      }),
    );
    // The sampling kernel keeps physical mana sources distinct. No alias-witness
    // quotient is needed to avoid enumerating the outer chance tree.
    if (
      deferred &&
      (turn?.manaPrograms.has(physicalId) || turn?.permissionSources?.has(physicalId))
    )
      classes.set(physicalId, hash({ physicalId, behavior: classes.get(physicalId) }));
  }
  const histogram = (values: readonly string[]) => {
    const result: Record<string, number> = {};
    for (const id of values) result[classes.get(id)!] = (result[classes.get(id)!] ?? 0) + 1;
    return result;
  };
  function characteristicStack(state: AccessWindowState): string[] | undefined {
    if (!equipment) return undefined;
    const located = new Set(zones.flatMap((z) => state[z])),
      missing = state.cards.filter((c) => !located.has(c.physicalId)).map((c) => c.physicalId);
    if (!missing.length) return undefined;
    const receipts = {
      ...(state as SelectionAccessState).selectionUseReceipts,
      ...(state as ModalSelectionState).modalSelectionReceipts,
      ...(state as TopSelectionState).topSelectionReceipts,
    };
    for (const physicalId of missing) {
      const p = selection?.programs.get(physicalId) ?? topSelection?.programs.get(physicalId),
        receipt = receipts[physicalId];
      if (
        !p ||
        !receipt ||
        receipt.physicalId !== physicalId ||
        receipt.programHash !== p.programHash ||
        receipt.definitionId !== p.source.definitionId
      )
        fail("Unaccounted physical source during characteristic observation");
      const { receiptHash, ...body } = receipt;
      if (hash(body) !== receiptHash) fail("Detached resolving selection receipt");
    }
    // Read-only stack accounting. These ids never enter a held resource zone or any action/payment.
    return missing;
  }
  const permanentResource = (state: AccessWindowState, physicalId: string) => {
    const current = state as ManaWindowState,
      permanent = current.permanents[physicalId];
    const program =
      turn!.manaPrograms.get(physicalId) ??
      turn!.permanentTutors?.programs.get(physicalId) ??
      turn!.permanentTutors?.startingFrames?.components?.programs.get(physicalId) ??
      dynamics?.programs.get(physicalId) ??
      attachment?.programs.get(physicalId) ??
      equipment?.programs.get(physicalId) ??
      scheduled?.programs.get(physicalId) ??
      (dynamics && (state as DynamicTutorState).dynamicEntryReceipts?.[physicalId]
        ? getDynamicTutorCharacteristics(
            basic,
            state as DynamicTutorState,
            physicalId,
            characteristicStack(state),
          )
        : undefined);
    if (!program) fail("Unbound battlefield lifecycle in resource observation");
    // Supported lifecycle depends on readiness, never on the exact entry turn.
    // All surviving sources become ready next turn; equivalent old lands do not
    // need separate timestamp histories in the probability state.
    return {
      faceIndex: permanent.faceIndex,
      tapped: permanent.tapped,
      readyToTap:
        !program.creature ||
        program.haste ||
        Boolean(
          equipment?.programs.size &&
          equipment.executor
            .keywordsFor(state as EquipmentProtectionState, physicalId, characteristicStack(state))
            .includes("haste"),
        ) ||
        Boolean(
          dynamics &&
          getDynamicTutorCharacteristics(
            basic,
            state as DynamicTutorState,
            physicalId,
            characteristicStack(state),
          ).haste,
        ) ||
        permanent.controllerSinceTurn < current.turn,
    };
  };
  input.state.library = [
    ...input.state.library.slice(0, input.knownTopCount),
    ...input.state.library
      .slice(input.knownTopCount)
      .sort((a, b) => classes.get(a)!.localeCompare(classes.get(b)!) || a.localeCompare(b)),
  ];
  const observe = (state: AccessWindowState, top: number) => ({
    ...(equipment
      ? {
          protectionAttachments: (state as EquipmentProtectionState).protectionAttachments,
          protectionPreparationHistory: (state as EquipmentProtectionState)
            .protectionPreparationHistory,
        }
      : {}),
    ...(attachment
      ? { attachmentDrawReceipt: (state as AttachmentDrawState).attachmentDrawReceipt }
      : {}),
    ...(scheduled
      ? {
          scheduledPhase: (state as ScheduledClockState).scheduledPhase,
          scheduledDrawHistory: histogram(
            (state as ScheduledClockState).scheduledDrawHistory ?? [],
          ),
          scheduledHistoryTurn: (state as ScheduledClockState).scheduledHistoryTurn,
          scheduledFiredTurn: (state as ScheduledClockState).scheduledFiredTurn,
          scheduledFiredEvents: (state as ScheduledClockState).scheduledFiredEvents,
          scheduledDrawReceipt: (state as ScheduledClockState).scheduledDrawReceipt,
        }
      : {}),
    ...(topSelection
      ? {
          topSelectionResolutions: Object.entries(
            (state as TopSelectionState).topSelectionReceipts ?? {},
          ).map(([id, r]) => ({ source: classes.get(id), programHash: r.programHash })),
        }
      : {}),
    ...(modal
      ? {
          modalResolutions: Object.entries(
            (state as ModalSelectionState).modalSelectionReceipts ?? {},
          ).map(([id, r]) => ({
            source: classes.get(id),
            choice: r.choice,
            nextInstruction: r.nextInstruction,
            failedMandatoryDraw: r.failedMandatoryDraw,
          })),
        }
      : {}),
    ...(dynamics
      ? {
          tutorContinuousEffects: (state as DynamicTutorState).tutorContinuousEffects,
          dynamicEntryReceipts: (state as DynamicTutorState).dynamicEntryReceipts,
        }
      : {}),
    hand: histogram(state.hand),
    battlefield: histogram(state.battlefield),
    graveyard: histogram(state.graveyard),
    command: histogram(state.command),
    exile: histogram(state.exile),
    known: histogram(state.knownPhysicalIds),
    knownTop: state.library.slice(0, top).map((id) => classes.get(id)!),
    unobservedByClass: histogram(
      selection
        ? selectionLibraryView(state as SelectionAccessState, top).unknownPhysicalIds
        : state.library.slice(top),
    ),
    ...(selection
      ? {
          knownBottom: selectionLibraryView(
            state as SelectionAccessState,
            top,
          ).knownBottomPhysicalIds.map((id) => classes.get(id)!),
          selectionResolutions: Object.entries(
            (state as SelectionAccessState).selectionUseReceipts ?? {},
          ).map(([id, receipt]) => ({
            source: classes.get(id),
            buyback: receipt.buyback,
            nextInstruction: receipt.nextInstruction,
          })),
        }
      : {}),
    ...(turn?.resourceEquivalence
      ? { manaEquivalence: manaEquivalence(state.mana) }
      : { mana: state.mana }),
    life: state.life,
    phase: state.phase,
    ...(turn
      ? {
          turn: (state as ManaWindowState).turn,
          landsPlayedThisTurn: (state as ManaWindowState).landsPlayedThisTurn,
          permanentResources: state.battlefield
            .map((id) => ({ sourceClass: classes.get(id), ...permanentResource(state, id) }))
            .sort((a, b) => hash(a).localeCompare(hash(b))),
        }
      : {}),
    ...(turn?.permanentTutors
      ? { commanderCasts: (state as PermanentTutorState).commanderCasts }
      : {}),
    ...(turn?.permissionSources
      ? {
          permissionWindows: (state as PermissionState).permissionWindows,
          permissionUseCounts: (state as PermissionState).permissionUseCounts,
        }
      : {}),
  });
  const nodes = new Map<string, Node>(),
    memo = new Map<string, string>();
  const terminalHints = new Set<string>(),
    chanceSuccessors = new Map<string, { realize: () => string; view?: Node }>();
  let chanceSuccessorsRealized = 0;
  const pendingNodes = new Map<string, () => Node>(),
    policyFrames = new Map<string, () => number[]>();
  const observations = new Map<string, ReturnType<typeof observe>>(),
    actionDetails = new Map<string, Action>();
  const stageAllocations: Record<string, number> = {};
  type ClosureUses = Extract<Action, { kind: "deterministic-suffix" }>["uses"];
  type ClosureShape = {
    sourceZones: Array<(typeof zones)[number]>;
    mana: AccessWindowState["mana"];
    life: number;
    landsPlayedThisTurn: number;
    permanents: Record<string, { faceIndex: number; tapped: boolean }>;
    uses: ClosureUses;
    achievedEventIds: string[];
  };
  const resourceClosureCache = { hits: 0, computations: 0, storedShapes: 0, evictions: 0 };
  const closureCache = new Map<string, ClosureShape[]>();
  let operations = 0,
    edgeCount = 0;
  function capacityFailure(resource: CompilerCapacityDiagnostic["resource"]): never {
    throw new SourceBoundAccessError(
      "Access compiler " +
        { states: "state", edges: "edge", operations: "operation" }[resource] +
        " budget exceeded",
      {
        schemaVersion: "AccessCompilerCapacityDiagnostic@1",
        resource,
        allocatedStates: memo.size + (chanceDemand ? chanceSuccessors.size : 0),
        completedStates: nodes.size,
        completedEdges: edgeCount,
        compilerOperations: operations,
        stageAllocations: { ...stageAllocations },
        resourceClosureCache: { ...resourceClosureCache },
      },
    );
  }
  const spend = () => {
    turn?.onCompilerSpend?.();
    if (++operations > input.budget.maximumCompilerOperations) capacityFailure("operations");
  };
  const physicallyImpossibleEvents = new Set<string>();
  const selectionChoiceProgress = new Map<string, number[]>();
  const scheduledActionRanks = new Map<string, number[]>();
  function recordScheduledDraw(state: AccessWindowState, ids: string[]) {
    if (!scheduled || (state as ManaWindowState).turn < 1) return;
    const current = state as ScheduledClockState;
    if (current.scheduledHistoryTurn !== current.turn) {
      current.scheduledHistoryTurn = current.turn;
      current.scheduledDrawHistory = [];
    }
    current.scheduledDrawHistory = [...new Set([...(current.scheduledDrawHistory ?? []), ...ids])];
  }
  function attachmentFrame(state: AccessWindowState) {
    if (!attachment) return [];
    const eligible = [...turn!.manaPrograms].filter(([, p]) => p.creature).map(([id]) => id),
      potential = eligible.some((id) => state.hand.includes(id) || state.battlefield.includes(id));
    return [
      potential && [...attachment.programs].some(([id]) => state.battlefield.includes(id)) ? 1 : 0,
      potential
        ? Math.max(
            0,
            ...[...attachment.programs]
              .filter(([id]) => state.hand.includes(id))
              .map(([, p]) => compileWindowPaymentProgress([p.printedManaCost])(state)),
          )
        : 0,
    ];
  }
  function scheduledFrame(state: AccessWindowState) {
    if (!scheduled) return [];
    const current = state as ScheduledClockState,
      active = [...scheduled.programs].filter(([id]) => state.battlefield.includes(id)),
      loss = active.reduce(
        (n, [, p]) =>
          n +
          p.instructions
            .filter((i) => i.operation === "lose-life")
            .reduce((n, i) => n + i.count, 0),
        0,
      ),
      future = current.turn < turn!.byTurn;
    const live = future
      ? state.life > loss
        ? active.length
        : active.length
          ? -active.length
          : 0
      : 0;
    return [
      live,
      Math.max(
        0,
        ...[...scheduled.programs]
          .filter(([id]) => state.hand.includes(id))
          .map(([, p]) => compileWindowPaymentProgress([p.printedManaCost])(state)),
      ),
    ];
  }
  function actualGoalProgress(state: AccessWindowState) {
    return Math.max(
      0,
      ...input.events
        .filter((e) => input.objectiveEventIds.includes(e.eventId))
        .map((e) => matchSlots(e, (id, zone) => state[zone].includes(id)) / e.slots.length),
    );
  }
  function remainingScheduledLoss(state: AccessWindowState) {
    const current = state as ScheduledClockState;
    return [...scheduled!.programs]
      .filter(
        ([id, p]) =>
          state.battlefield.includes(id) &&
          current.permanents[id].enteredTurn < current.turn &&
          !(current.scheduledFiredEvents ?? []).includes(
            JSON.stringify([id, p.programHash, p.stage]),
          ),
      )
      .reduce(
        (n, [, p]) =>
          n +
          p.instructions
            .filter((i) => i.operation === "lose-life")
            .reduce((n, i) => n + i.count, 0),
        0,
      );
  }
  function scheduledRank(
    owner: string,
    selected: { actionId: string; target: string },
    rank: number[],
  ) {
    scheduledActionRanks.set(JSON.stringify([owner, selected.actionId]), rank);
    return selected;
  }
  const modalPreparationRanks = new Map<string, number>();
  function modalResourceFrame(state: AccessWindowState) {
    const current = Object.values(state.mana).reduce((n, v) => n + v, 0),
      window = state as ManaWindowState;
    const ready = [...turn!.manaPrograms].reduce((total, [id, program]) => {
      const permanent = window.permanents[id];
      if (
        !permanent ||
        (program.creature && !program.haste && permanent.controllerSinceTurn >= window.turn)
      )
        return total;
      return (
        total +
        Math.max(
          0,
          ...program.modes
            .filter(
              (mode) =>
                !mode.sacrifice &&
                (!mode.tap || !permanent.tapped) &&
                mode.costStrings.every((cost) => /^(?:\{0\})*$/.test(cost)),
            )
            .flatMap((mode) =>
              mode.production.map((pool) => Object.values(pool).reduce((n, v) => n + v, 0)),
            ),
        )
      );
    }, 0);
    return [current + ready, current];
  }
  const selectionDecisionAliases = new Map<string, string>();
  function selectionProgress(state: AccessWindowState, top: number) {
    const objectives = input.events.filter(
      (event) =>
        input.objectiveEventIds.includes(event.eventId) &&
        !physicallyImpossibleEvents.has(event.eventId),
    );
    if (!objectives.length) return [0, 0];
    return [
      Math.max(
        ...objectives.map(
          (event) =>
            matchSlots(
              event,
              (source, zone) =>
                state[zone].includes(source) ||
                (zone !== "command" && state.library.slice(0, top).includes(source)),
            ) / event.slots.length,
        ),
      ),
      -Math.min(
        top,
        ...state.library
          .slice(0, top)
          .flatMap((source, index) =>
            objectives.some((event) =>
              event.slots.some(
                (slot) =>
                  slot.zone !== "command" &&
                  !state[slot.zone].includes(source) &&
                  slot.physicalIds.includes(source),
              ),
            )
              ? [index]
              : [],
          ),
      ),
    ];
  }
  if (additional)
    for (const event of input.events) {
      const assigned = new Map<string, number>();
      const assign = (slot: number, seen: Set<string>): boolean => {
        for (const physicalId of event.slots[slot].physicalIds) {
          spend();
          if (seen.has(physicalId)) continue;
          seen.add(physicalId);
          const previous = assigned.get(physicalId);
          if (previous === undefined || assign(previous, seen)) {
            assigned.set(physicalId, slot);
            return true;
          }
        }
        return false;
      };
      if (!event.slots.every((_, index) => assign(index, new Set())))
        physicallyImpossibleEvents.add(event.eventId);
    }
  const paymentChecks = new Map<string, ReturnType<typeof compileWindowPaymentCheck>>();
  function canPay(costs: string[], state: AccessWindowState) {
    const key = JSON.stringify(costs);
    if (!paymentChecks.has(key)) {
      spend();
      paymentChecks.set(key, compileWindowPaymentCheck(costs));
    }
    return paymentChecks.get(key)!(state);
  }
  const startingProgress = turn?.permanentTutors?.startingFrames?.startupProgress
    ? input.events
        .filter((event) => input.objectiveEventIds.includes(event.eventId))
        .map((event) => ({
          progress: compileWindowPaymentProgress(turn!.eventCosts.get(event.eventId)!),
          colored: Object.fromEntries(
            MANA_COLORS.map((color) => [
              color,
              turn!.eventCosts
                .get(event.eventId)!
                .reduce(
                  (sum, cost) =>
                    sum + (cost.match(new RegExp("\\{" + color + "\\}", "g")) ?? []).length,
                  0,
                ),
            ]),
          ) as AccessWindowState["mana"],
        }))
    : [];
  const permanentProgress = new Map<string, ReturnType<typeof compileWindowPaymentProgress>>();
  const dynamicProgress = new Map<string, ReturnType<typeof compileWindowPaymentProgress>>();
  function dynamicPaymentProgress(state: AccessWindowState, potential: boolean) {
    if (!dynamics) return 0;
    const resources = { mana: { ...state.mana }, life: state.life },
      current = state as DynamicTutorState;
    if (potential)
      for (const [id, program] of turn!.manaPrograms) {
        const permanent = current.permanents[id];
        if (
          !permanent ||
          permanent.tapped ||
          program.sourceKind === "ritual" ||
          (program.creature &&
            !program.haste &&
            !getDynamicTutorCharacteristics(basic, current, id, characteristicStack(current))
              .haste &&
            permanent.controllerSinceTurn >= current.turn)
        )
          continue;
        for (const color of MANA_COLORS)
          resources.mana[color] += Math.max(
            0,
            ...program.modes.flatMap((mode) => mode.production.map((p) => p[color])),
          );
      }
    const additionalProgress = additional
      ? [...additional.programs]
          .filter(([id]) => state.hand.includes(id))
          .flatMap(([, p]) => {
            const hasBody = state.battlefield.some((id) =>
              facts
                .get(cards.get(id)!)!
                .faces.find((face) => face.faceIndex === current.permanents[id].faceIndex)!
                .cardTypes.includes("Creature"),
            );
            const bodyCosts = hasBody
              ? [[]]
              : state.hand.flatMap((id) => {
                  const body =
                    turn!.manaPrograms.get(id) ??
                    turn!.permanentTutors?.startingFrames?.components?.programs.get(id);
                  return body?.creature && body.deploymentCost ? [[body.deploymentCost]] : [];
                });
            return bodyCosts.map((cost) => {
              const costs = [...cost, p.printedManaCost],
                key = JSON.stringify(costs);
              if (!dynamicProgress.has(key))
                dynamicProgress.set(key, compileWindowPaymentProgress(costs));
              return dynamicProgress.get(key)!(resources);
            });
          })
      : [];
    return Math.max(
      0,
      ...additionalProgress,
      ...[...dynamics.programs]
        .filter(([id]) => state.hand.includes(id) || state.battlefield.includes(id))
        .map(([id, p]) => {
          const goalValues = input.events
              .flatMap((e) =>
                e.slots.filter((s) => s.zone === "battlefield").flatMap((s) => s.physicalIds),
              )
              .filter(
                (target) => state.library.includes(target) || state.graveyard.includes(target),
              )
              .filter((target) => p.candidateOracleIds.includes(cards.get(target)!))
              .map((target) => facts.get(cards.get(target)!)!.manaValue),
            x = goalValues.length ? Math.min(...goalValues) : 0,
            costs =
              p.sourceMode === "spell"
                ? [p.castingCost.replaceAll("{X}", "{" + x + "}")]
                : [...(state.hand.includes(id) ? [p.castingCost] : []), p.activationCost!],
            key = JSON.stringify(costs);
          if (!dynamicProgress.has(key))
            dynamicProgress.set(key, compileWindowPaymentProgress(costs));
          return dynamicProgress.get(key)!(resources);
        }),
    );
  }
  function componentPaymentProgress(state: AccessWindowState, potential: boolean) {
    const components = turn?.permanentTutors?.startingFrames?.components;
    if (!components) return 0;
    const resources = { mana: { ...state.mana }, life: state.life };
    if (potential)
      for (const [physicalId, program] of turn!.manaPrograms) {
        if (!state.battlefield.includes(physicalId)) continue;
        const permanent = (state as ManaWindowState).permanents[physicalId];
        if (
          program.sourceKind === "ritual" ||
          permanent.tapped ||
          (program.creature &&
            !program.haste &&
            !(
              dynamics &&
              getDynamicTutorCharacteristics(
                basic,
                state as DynamicTutorState,
                physicalId,
                characteristicStack(state),
              ).haste
            ) &&
            permanent.controllerSinceTurn >= (state as ManaWindowState).turn)
        )
          continue;
        const modes = program.modes.filter((mode) =>
          canPay(mode.costStrings.length ? mode.costStrings : ["{0}"], state),
        );
        for (const color of MANA_COLORS)
          resources.mana[color] += Math.max(
            0,
            ...modes.flatMap((mode) => mode.production.map((pool) => pool[color])),
          );
      }
    return Math.max(
      0,
      ...[...components.programs]
        .filter(
          ([physicalId]) =>
            state.hand.includes(physicalId) ||
            state.command.includes(physicalId) ||
            state.battlefield.includes(physicalId),
        )
        .flatMap(([physicalId, program]) =>
          input.events
            .filter((event) => input.objectiveEventIds.includes(event.eventId))
            .map((event) => {
              const costs = [
                  ...(state.battlefield.includes(physicalId)
                    ? []
                    : [
                        program.deploymentCost,
                        ...(state.command.includes(physicalId)
                          ? [
                              "{" +
                                2 *
                                  ((state as PermanentTutorState).commanderCasts?.[physicalId] ??
                                    0) +
                                "}",
                            ]
                          : []),
                      ]),
                  ...turn!.eventCosts.get(event.eventId)!,
                ],
                key = "component:" + JSON.stringify(costs);
              if (!permanentProgress.has(key))
                permanentProgress.set(key, compileWindowPaymentProgress(costs));
              return permanentProgress.get(key)!(resources);
            }),
        ),
    );
  }
  const tutorPaymentProgress = turn?.tutorSources
    ? [...turn.tutorSources].map(([physicalId, program]) => ({
        physicalId,
        sourceCheck: compileWindowPaymentCheck([program.printedManaCost]),
        checks: [...turn.eventCosts.values()].map((costs) => {
          spend();
          return compileWindowPaymentProgress([program.printedManaCost, ...costs]);
        }),
      }))
    : [];
  function recordAllocation(stage: string, state: AccessWindowState) {
    const key = stage + (turn ? "@turn:" + (state as ManaWindowState).turn : "");
    stageAllocations[key] = (stageAllocations[key] ?? 0) + 1;
  }
  function intern(
    context: { stage: string; [key: string]: unknown },
    state: AccessWindowState,
    top: number,
    build: (id: string) => Node,
  ): string {
    spend();
    const observation = observe(state, top),
      key = hash([context, observation]),
      existing = memo.get(key);
    if (existing) return existing;
    if (memo.size + (chanceDemand ? chanceSuccessors.size : 0) >= input.budget.maximumStates)
      capacityFailure("states");
    const id = "access-state:" + key;
    memo.set(key, id);
    recordAllocation(context.stage, state);
    if (lazyRanking && context.stage === "terminal") terminalHints.add(id);
    const complete = () => {
      const node = build(id);
      edgeCount +=
        node.kind === "chance"
          ? node.outcomes.length
          : node.kind === "decision"
            ? node.actions.length
            : 0;
      if (edgeCount > input.budget.maximumEdges) capacityFailure("edges");
      nodes.set(id, node);
      if (node.kind === "decision") observations.set(id, observation);
      return node;
    };
    if (deferred) {
      pendingNodes.set(id, complete);
      policyFrames.set(id, () => {
        const objectives = input.events.filter(
          (event) =>
            input.objectiveEventIds.includes(event.eventId) &&
            !physicallyImpossibleEvents.has(event.eventId),
        );
        if (!objectives.length) return [0, 0];
        const matched = objectives.map((event) =>
          matchSlots(event, (source, zone) => state[zone].includes(source)),
        );
        return [
          Math.max(...objectives.map((event, index) => matched[index] / event.slots.length)),
          matched.reduce((sum, value) => sum + value, 0),
          ...(selection
            ? [
                Math.max(
                  ...objectives.map(
                    (event) =>
                      matchSlots(
                        event,
                        (source, zone) =>
                          state[zone].includes(source) ||
                          (zone !== "command" && state.library.slice(0, top).includes(source)),
                      ) / event.slots.length,
                  ),
                ),
                -Math.min(
                  top,
                  ...state.library
                    .slice(0, top)
                    .flatMap((source, index) =>
                      objectives.some((event) =>
                        event.slots.some(
                          (slot) =>
                            slot.zone !== "command" &&
                            !state[slot.zone].includes(source) &&
                            slot.physicalIds.includes(source),
                        ),
                      )
                        ? [index]
                        : [],
                    ),
                ),
              ]
            : []),
          ...(equipment
            ? [
                [...equipment.programs.keys()].filter((id) => state.battlefield.includes(id))
                  .length,
                Object.values(
                  (state as EquipmentProtectionState).protectionAttachments ?? {},
                ).filter((id) =>
                  input.events.some((e) => e.slots.some((slot) => slot.physicalIds.includes(id))),
                ).length,
              ]
            : []),
          ...(attachment ? attachmentFrame(state) : []),
          ...(scheduled ? scheduledFrame(state) : []),
          ...(dynamics
            ? [dynamicPaymentProgress(state, true), dynamicPaymentProgress(state, false)]
            : []),
          ...(turn?.permanentTutors?.startingFrames?.startupProgress
            ? [
                Math.max(0, ...startingProgress.map((row) => row.progress(state))),
                Math.max(
                  0,
                  ...startingProgress.map((row) =>
                    MANA_COLORS.reduce(
                      (sum, color) =>
                        sum +
                        Math.min(state.mana[color], row.colored[color]) /
                          Math.max(
                            1,
                            [...turn.manaPrograms].filter(
                              ([id, program]) =>
                                state.battlefield.includes(id) &&
                                program.modes.some((mode) =>
                                  mode.production.some((pool) => pool[color] > 0),
                                ),
                            ).length,
                          ),
                      0,
                    ),
                  ),
                ),
              ]
            : []),
          ...(turn?.permanentTutors?.startingFrames?.components
            ? [
                [...turn.permanentTutors.startingFrames.components.programs.keys()].filter((id) =>
                  state.battlefield.includes(id),
                ).length,
                componentPaymentProgress(state, false),
                componentPaymentProgress(state, true),
              ]
            : []),
          ...(turn?.permanentTutors
            ? [
                [...turn.permanentTutors.programs.keys()].filter((id) =>
                  state.battlefield.includes(id),
                ).length,
                Math.max(
                  0,
                  ...[...turn.permanentTutors.programs]
                    .filter(
                      ([id]) =>
                        state.hand.includes(id) ||
                        state.command.includes(id) ||
                        state.battlefield.includes(id),
                    )
                    .flatMap(([id, program]) =>
                      objectives.map((event) => {
                        const key = JSON.stringify([
                          id,
                          state.battlefield.includes(id),
                          state.command.includes(id)
                            ? (state as PermanentTutorState).commanderCasts?.[id]
                            : null,
                          event.eventId,
                        ]);
                        if (!permanentProgress.has(key))
                          permanentProgress.set(
                            key,
                            compileWindowPaymentProgress([
                              ...(state.battlefield.includes(id)
                                ? []
                                : [
                                    program.deploymentCost,
                                    ...(state.command.includes(id)
                                      ? [
                                          "{" +
                                            2 *
                                              ((state as PermanentTutorState).commanderCasts?.[
                                                id
                                              ] ?? 0) +
                                            "}",
                                        ]
                                      : []),
                                  ]),
                              ...program.activationManaCosts,
                              ...turn!.eventCosts.get(event.eventId)!,
                            ]),
                          );
                        return permanentProgress.get(key)!(state);
                      }),
                    ),
                ),
              ]
            : []),
          ...(turn?.tutorSources
            ? [
                Math.max(
                  ...objectives.map(
                    (event) =>
                      matchSlots(
                        event,
                        (source, zone) =>
                          state[zone].includes(source) ||
                          (zone === "hand" && state.library.slice(0, top).includes(source)),
                      ) / event.slots.length,
                  ),
                ),
              ]
            : []),
          ...(turn?.tutorSources && turn.support
            ? [
                [...turn.support.distinguished].filter(
                  (id) => state.hand.includes(id) || state.battlefield.includes(id),
                ).length,
              ]
            : []),
          ...(turn?.tutorSources && turn.support
            ? [
                tutorPaymentProgress.some(
                  (row) => state.hand.includes(row.physicalId) && row.sourceCheck(state),
                )
                  ? 1
                  : 0,
              ]
            : []),
          ...(turn?.tutorSources
            ? [
                Math.max(
                  0,
                  ...tutorPaymentProgress
                    .filter((row) => state.hand.includes(row.physicalId))
                    .flatMap((row) => row.checks.map((check) => check(state))),
                ),
              ]
            : []),
          ...(turn?.support
            ? [
                Math.max(...[...turn.support.progress.values()].map((check) => check(state))),
                [...turn.support.distinguished].filter(
                  (id) => state.hand.includes(id) || state.battlefield.includes(id),
                ).length,
              ]
            : []),
          state.battlefield.filter((source) => turn?.manaPrograms.has(source)).length,
          state.hand.filter((source) => turn?.manaPrograms.has(source)).length +
            (turn?.permissionSources
              ? state.exile.filter(
                  (source) => turn.manaPrograms.has(source) && activePermission(state, source),
                ).length
              : 0),
          state.life,
        ];
      });
    } else complete();
    return id;
  }
  function deferredChanceSuccessor(
    parent: string,
    key: string,
    state: AccessWindowState,
    realize: () => string,
  ) {
    spend();
    const id = "access-outcome:" + hash({ parent, key });
    if (chanceSuccessors.has(id)) return id;
    if (memo.size + chanceSuccessors.size >= input.budget.maximumStates) capacityFailure("states");
    recordAllocation("sampled-chance-successor", state);
    chanceSuccessors.set(id, { realize });
    return id;
  }
  function getNode(id: string): Node {
    const deferredOutcome = chanceDemand ? chanceSuccessors.get(id) : undefined;
    if (deferredOutcome) {
      if (deferredOutcome.view) return deferredOutcome.view;
      spend();
      const realId = deferredOutcome.realize(),
        resolved = getNode(realId),
        view = { ...resolved, id };
      if (selection)
        selectionDecisionAliases.set(id, selectionDecisionAliases.get(realId) ?? realId);
      edgeCount +=
        view.kind === "chance"
          ? view.outcomes.length
          : view.kind === "decision"
            ? view.actions.length
            : 0;
      if (edgeCount > input.budget.maximumEdges) capacityFailure("edges");
      deferredOutcome.view = view;
      chanceSuccessorsRealized++;
      const observation = observations.get(realId);
      if (observation) observations.set(id, observation);
      return view;
    }

    const current = nodes.get(id);
    if (current) return current;
    const pending = pendingNodes.get(id);
    if (!pending) fail("Unknown lazy model node");
    pendingNodes.delete(id);
    return pending();
  }
  function modalCastRank(detail: Action | undefined) {
    if (detail?.kind !== "selection-cast" || !detail.modalChoice) return [0, 0];
    const resource = { mana: detail.remainingMana, life: detail.life };
    const eventReserve = Math.max(
      0,
      ...input.events
        .filter((e) => input.objectiveEventIds.includes(e.eventId))
        .map((e) => Number(compileWindowPaymentCheck(turn!.eventCosts.get(e.eventId)!)(resource))),
    );
    return [eventReserve, detail.modalChoice.chosenX];
  }
  function policyAction(id: string, actions: ReadonlyArray<{ actionId: string; target: string }>) {
    if (!deferred || getNode(id).kind !== "decision" || !actions.length)
      fail("Invalid observed policy decision");
    const sourceIdentity = new Map(
      [...classes].map(([physicalId, key]) => [key, cards.get(physicalId)!]),
    );
    function normalized(value: unknown): unknown {
      if (typeof value === "string") return cards.get(value) ?? sourceIdentity.get(value) ?? value;
      if (Array.isArray(value)) return value.map(normalized);
      if (value && typeof value === "object")
        return Object.fromEntries(
          Object.entries(value).map(([key, child]) => [key, normalized(child)]),
        );
      return value;
    }
    const payableAttachment = Boolean(
      attachment && actions.some((a) => actionDetails.get(a.actionId)?.kind === "attachment-equip"),
    );
    const payableSelection = Boolean(
      selection && actions.some((a) => actionDetails.get(a.actionId)?.kind === "selection-cast"),
    );
    const payablePermission = Boolean(
      turn?.permissionSources &&
      actions.some(
        (action) => actionDetails.get(action.actionId)?.kind === "cast-permission-source",
      ),
    );
    const ranked = actions.map((action) => {
      const target = lazyRanking
          ? (nodes.get(action.target) ??
            (terminalHints.has(action.target)
              ? getNode(action.target)
              : { kind: "unexpanded-nonterminal" as const }))
          : getNode(action.target),
        positive =
          target.kind === "terminal" &&
          target.achievedRouteIds.some((route) => input.objectiveEventIds.includes(route));
      return {
        ...action,
        rank: [
          positive ? 1 : 0,
          ...(attachment
            ? [
                payableAttachment && actionDetails.get(action.actionId)?.kind === "attachment-equip"
                  ? 1
                  : 0,
              ]
            : []),
          ...(scheduled
            ? (scheduledActionRanks.get(
                JSON.stringify([selectionDecisionAliases.get(id) ?? id, action.actionId]),
              ) ?? [0, 0, 0, 0])
            : []),
          ...(selectionChoiceProgress.get(
            JSON.stringify([selectionDecisionAliases.get(id) ?? id, action.actionId]),
          ) ?? (selection ? [0, 0] : [])),
          target.kind === "terminal" ? 0 : 1,
          ...(turn?.permissionSources
            ? [
                payablePermission && actionDetails.get(action.actionId)?.kind !== "next-turn"
                  ? 1
                  : 0,
              ]
            : []),
          ...(selection
            ? [payableSelection && actionDetails.get(action.actionId)?.kind !== "next-turn" ? 1 : 0]
            : []),
          ...(modal
            ? [
                modalPreparationRanks.get(
                  JSON.stringify([selectionDecisionAliases.get(id) ?? id, action.actionId]),
                ) ?? 0,
                ...modalCastRank(actionDetails.get(action.actionId)),
              ]
            : []),
          ...(policyFrames.get(action.target)?.() ?? [0, 0, 0, 0, 0]),
          ...(turn?.permissionSources
            ? [actionDetails.get(action.actionId)?.kind === "cast-permission-source" ? 1 : 0]
            : []),
        ],
        key: hash(normalized(actionDetails.get(action.actionId))),
      };
    });
    ranked.sort((a, b) => {
      for (let index = 0; index < a.rank.length; index++)
        if (a.rank[index] !== b.rank[index]) return b.rank[index] - a.rank[index];
      return a.key.localeCompare(b.key) || a.actionId.localeCompare(b.actionId);
    });
    return ranked[0].actionId;
  }
  const slotMatchingCache = new Map<string, number>();
  function matchSlots(
    event: Input["events"][number],
    allows: (id: string, zone: Input["events"][number]["slots"][number]["zone"]) => boolean,
  ) {
    // Reuse only an identical bipartite graph. Current-zone matching and an
    // optimistic reachability bound can share a result only when every edge
    // agrees. Payments, remaining observations and their bounds stay outside.
    const eligible = event.slots.map((slot) => slot.physicalIds.map((id) => allows(id, slot.zone)));
    const key = JSON.stringify([event.eventId, eligible]);
    const cached = slotMatchingCache.get(key);
    if (cached !== undefined) {
      slotMatchingCache.delete(key);
      slotMatchingCache.set(key, cached);
      return cached;
    }
    const assigned = new Map<string, number>();
    function augment(slot: number, seen: Set<string>): boolean {
      for (let index = 0; index < event.slots[slot].physicalIds.length; index++) {
        spend();
        const id = event.slots[slot].physicalIds[index];
        if (!eligible[slot][index] || seen.has(id)) continue;
        seen.add(id);
        const owner = assigned.get(id);
        if (owner === undefined || augment(owner, seen)) {
          assigned.set(id, slot);
          return true;
        }
      }
      return false;
    }
    let matched = 0;
    for (let slot = 0; slot < event.slots.length; slot++) if (augment(slot, new Set())) matched++;
    if (slotMatchingCache.size >= RESOURCE_EQUIVALENCE_POLICY.slotMatchingCache.maximumEntries) {
      slotMatchingCache.delete(slotMatchingCache.keys().next().value!);
    }
    slotMatchingCache.set(key, matched);
    return matched;
  }
  function assessEvent(event: Input["events"][number], state: AccessWindowState) {
    const frame = turn?.permanentTutors?.startingFrames?.executors.get(event.eventId);
    if (frame) {
      spend();
      const result = frame.execute(state as ManaWindowState);
      if (result.status === "unsupported")
        fail("Unsupported bound starting frame: " + result.reasonCodes.join(","));
      const ready = result.status === "ready",
        check = turn?.support?.checks.get(event.eventId);
      return {
        slotsMatched: ready,
        achieved: ready && (!check || check(state, turn!.eventCosts.get(event.eventId)!)),
      };
    }
    const assigned = new Map<string, number>();
    function augment(slot: number, seen: Set<string>): boolean {
      for (const id of event.slots[slot].physicalIds) {
        spend();
        if (seen.has(id) || !state[event.slots[slot].zone].includes(id)) continue;
        seen.add(id);
        const owner = assigned.get(id);
        if (owner === undefined || augment(owner, seen)) {
          assigned.set(id, slot);
          return true;
        }
      }
      return false;
    }
    const slotsMatched = turn?.resourceEquivalence
      ? matchSlots(event, (id, zone) => state[zone].includes(id)) === event.slots.length
      : event.slots.every((_, index) => augment(index, new Set()));
    const check = turn?.support?.checks.get(event.eventId);
    if (check && slotsMatched) {
      spend();
      return { slotsMatched, achieved: check(state, turn!.eventCosts.get(event.eventId)!) };
    }
    return {
      slotsMatched,
      achieved:
        slotsMatched &&
        (!turn ||
          payWindowCosts(
            {
              hand: {},
              battlefield: {},
              graveyard: {},
              command: {},
              tapped: {},
              mana: state.mana,
              life: state.life,
            },
            turn.eventCosts.get(event.eventId)!,
          ).length > 0),
    };
  }
  function achieved(event: Input["events"][number], state: AccessWindowState) {
    return assessEvent(event, state).achieved;
  }
  const coloredAcquisitionCache = new Map<string, number>();
  const manaPaymentFloors = new Map<string, number>();
  function manaPaymentFloor(costs: readonly string[]) {
    const key = JSON.stringify(costs);
    if (!manaPaymentFloors.has(key)) manaPaymentFloors.set(key, windowManaPaymentLowerBound(costs));
    return manaPaymentFloors.get(key)!;
  }
  const sourceManaUpperBounds = new Map<string, number>();
  if (turn?.resourceEquivalence && !programs.size && !topSelection?.programs.size)
    for (const [source, program] of turn.manaPrograms) {
      // Every supported mode consumes the source or its tap. Counting all modes
      // deliberately permits incompatible choices, giving an upper bound. Ritual
      // deployment is paid once; permanent deployment and readiness are relaxed.
      const gross = program.modes.reduce(
        (sum, mode) =>
          sum +
          Math.max(
            0,
            Math.max(
              ...mode.production.map((pool) =>
                MANA_COLORS.reduce((total, color) => total + pool[color], 0),
              ),
            ) - (program.sourceKind === "ritual" ? 0 : manaPaymentFloor(mode.costStrings)),
          ),
        0,
      );
      const amount = Math.max(
        0,
        gross - (program.sourceKind === "ritual" ? manaPaymentFloor([program.deploymentCost!]) : 0),
      );
      sourceManaUpperBounds.set(
        source,
        Number.isSafeInteger(amount) ? amount : Number.POSITIVE_INFINITY,
      );
    }
  function totalManaAcquisitionLowerBound(
    event: Input["events"][number],
    state: AccessWindowState,
  ) {
    const required = manaPaymentFloor(turn!.eventCosts.get(event.eventId)!);
    if (!required) return 0;
    const components = new Set(event.slots.flatMap((slot) => slot.physicalIds));
    let available = MANA_COLORS.reduce((sum, color) => sum + state.mana[color], 0);
    const future: number[] = [];
    for (const [source, amount] of sourceManaUpperBounds) {
      if (
        state.hand.includes(source) ||
        state.battlefield.includes(source) ||
        (state.library.includes(source) && components.has(source))
      )
        available += amount;
      else if (state.library.includes(source)) future.push(amount);
    }
    if (available >= required) return 0;
    future.sort((a, b) => b - a);
    for (let count = 0; count < future.length; count++) {
      available += future[count];
      if (available >= required) return count + 1;
    }
    return Number.POSITIVE_INFINITY;
  }
  function coloredAcquisitionLowerBound(
    event: Input["events"][number],
    state: AccessWindowState,
  ): number {
    const required = MANA_COLORS.map(
      (color) =>
        (
          turn!.eventCosts
            .get(event.eventId)!
            .join("")
            .match(/\{[^}]+\}/g) ?? []
        ).filter((symbol) => symbol === "{" + color + "}").length,
    );
    if (
      !required.some(Boolean) ||
      required.reduce((size, count) => size * (count + 1), 1) >
        RESOURCE_EQUIVALENCE_POLICY.coloredAcquisitionBound.maximumDemandStates
    )
      return 0;
    const componentIds = new Set(event.slots.flatMap((slot) => slot.physicalIds));
    const sources = [...turn!.manaPrograms].map(([source, program]) => ({
      source,
      program,
      acquisition:
        state.hand.includes(source) || state.battlefield.includes(source)
          ? 0
          : state.library.includes(source)
            ? componentIds.has(source)
              ? 0
              : 1
            : -1,
    }));
    const modes = sources.flatMap(({ source, program, acquisition }, sourceIndex) =>
      acquisition < 0
        ? []
        : program.modes.map((mode) => ({
            source,
            sourceIndex,
            acquisition,
            production: mode.production,
            costs: MANA_COLORS.map(
              (color) =>
                (
                  [
                    ...(program.sourceKind === "ritual" ? [program.deploymentCost!] : []),
                    ...mode.costStrings,
                  ]
                    .join("")
                    .match(/\{[^}]+\}/g) ?? []
                ).filter((symbol) => symbol === "{" + color + "}").length,
            ),
          })),
    );
    if (modes.length > RESOURCE_EQUIVALENCE_POLICY.coloredAcquisitionBound.maximumModes) return 0;
    const caps = required.map(
      (needed, index) => needed + modes.reduce((sum, mode) => sum + mode.costs[index], 0),
    );
    const initial = MANA_COLORS.map((color, index) => Math.min(caps[index], state.mana[color]));
    const demandKey = required.join(",");
    const key =
      demandKey +
      ";" +
      initial.join(",") +
      ";" +
      sources.map((source) => source.acquisition).join(",");
    const cached = coloredAcquisitionCache.get(key);
    if (cached !== undefined) return cached;
    type Cover = { mana: number[]; mask: number };
    const queues: Cover[][] = Array.from({ length: modes.length + 1 }, () => []);
    queues[0].push({ mana: initial, mask: 0 });
    const seen = new Map<string, number>([["0;" + initial.join(","), 0]]);
    for (let acquisitions = 0; acquisitions < queues.length; acquisitions++) {
      for (let cursor = 0; cursor < queues[acquisitions].length; cursor++) {
        spend();
        const cover = queues[acquisitions][cursor];
        if (seen.get(cover.mask + ";" + cover.mana.join(",")) !== acquisitions) continue;
        if (required.every((needed, index) => cover.mana[index] >= needed)) {
          coloredAcquisitionCache.set(key, acquisitions);
          return acquisitions;
        }
        for (let index = 0; index < modes.length; index++) {
          const mode = modes[index];
          if (
            cover.mask & (1 << index) ||
            mode.costs.some((cost, color) => cover.mana[color] < cost)
          )
            continue;
          const alreadyAcquired = modes.some(
            (other, prior) =>
              other.sourceIndex === mode.sourceIndex && !!(cover.mask & (1 << prior)),
          );
          const nextAcquisitions = acquisitions + (alreadyAcquired ? 0 : mode.acquisition),
            mask = cover.mask | (1 << index);
          for (const production of mode.production) {
            spend();
            const mana = MANA_COLORS.map((color, colorIndex) =>
              Math.min(
                caps[colorIndex],
                cover.mana[colorIndex] - mode.costs[colorIndex] + production[color],
              ),
            );
            if (mana.every((amount, color) => amount <= cover.mana[color])) continue;
            const nextKey = mask + ";" + mana.join(","),
              prior = seen.get(nextKey);
            if (prior !== undefined && prior <= nextAcquisitions) continue;
            seen.set(nextKey, nextAcquisitions);
            if (
              seen.size > RESOURCE_EQUIVALENCE_POLICY.coloredAcquisitionBound.maximumRelaxedStates
            )
              return 0;
            queues[nextAcquisitions].push({ mana, mask });
          }
        }
      }
    }
    // Generic/permanent deployment costs, tap conflicts and non-mana limits
    // remain relaxed; colored ritual/activation payments retain their order.
    // This is only a necessary-condition bound, never a payment witness.
    coloredAcquisitionCache.set(key, Number.POSITIVE_INFINITY);
    return Number.POSITIVE_INFINITY;
  }
  function canEverAchieve(
    event: Input["events"][number],
    state: AccessWindowState,
    pendingObservations = 0,
  ) {
    if (physicallyImpossibleEvents.has(event.eventId)) return false;
    if (dynamics) return true;
    if (impossibleEvents.has(event.eventId)) return false;
    const libraryReachable =
      pendingObservations > 0 ||
      !turn?.resourceEquivalence ||
      programs.size > 0 ||
      Boolean(topSelection?.programs.size) ||
      (state as ManaWindowState).turn < turn.byTurn;
    const reachable = (
      physicalId: string,
      zone: Input["events"][number]["slots"][number]["zone"],
      includeLibrary: boolean,
    ) => {
      if (state[zone].includes(physicalId)) return true;
      const inHandOrLibrary =
        state.hand.includes(physicalId) || (includeLibrary && state.library.includes(physicalId));
      if (zone === "hand") return includeLibrary && state.library.includes(physicalId);
      if (zone === "command") return false; // No command-return action in this grammar.
      const program = turn?.manaPrograms.get(physicalId);
      if (
        zone === "battlefield" &&
        turn?.permanentTutors?.startingFrames?.components &&
        (inHandOrLibrary || state.command.includes(physicalId)) &&
        (turn.permanentTutors.startingFrames.components.programs.has(physicalId) ||
          turn.permanentTutors.programs.has(physicalId))
      )
        return true;
      if (zone === "battlefield")
        return inHandOrLibrary && !!program && program.sourceKind !== "ritual";
      // Cleanup may discard any hand card; this deliberately overestimates it.
      return (
        inHandOrLibrary ||
        (state.battlefield.includes(physicalId) && !!program?.modes.some((mode) => mode.sacrifice))
      );
    };
    if (turn?.resourceEquivalence && !programs.size && !topSelection?.programs.size) {
      const matched = matchSlots(event, (id, zone) => reachable(id, zone, false));
      // Only one natural draw remains per future turn. Maximum matching on
      // already accessible physical cards gives a conservative lower bound on
      // how many distinct library acquisitions the event still requires.
      const componentAcquisitions = event.slots.length - matched,
        remaining = pendingObservations + turn.byTurn - (state as ManaWindowState).turn;
      if (
        componentAcquisitions > remaining ||
        componentAcquisitions +
          Math.max(
            totalManaAcquisitionLowerBound(event, state),
            coloredAcquisitionLowerBound(event, state),
          ) >
          remaining
      )
        return false;
    }
    return (
      matchSlots(event, (id, zone) => reachable(id, zone, libraryReachable)) === event.slots.length
    );
  }
  function terminal(state: AccessWindowState, top: number, lost = false): string {
    if (turn?.resourceEquivalence) {
      // No further transitions can observe a terminal's physical state. Only
      // its complete reward vector matters, including non-objective events.
      spend();
      const achievedRouteIds = lost
        ? []
        : input.events
            .filter((event) => achieved(event, state))
            .map((event) => event.eventId)
            .sort();
      const key = hash({ stage: "absorbing-terminal", achievedRouteIds }),
        existing = memo.get(key);
      if (existing) return existing;
      if (memo.size + (chanceDemand ? chanceSuccessors.size : 0) >= input.budget.maximumStates)
        capacityFailure("states");
      const id = "access-state:" + key;
      memo.set(key, id);
      recordAllocation("absorbing-terminal", state);
      nodes.set(id, { id, kind: "terminal", achievedRouteIds });
      return id;
    }
    return intern({ stage: "terminal", lost }, state, top, (id) => ({
      id,
      kind: "terminal",
      achievedRouteIds: lost
        ? []
        : input.events.filter((event) => achieved(event, state)).map((event) => event.eventId),
    }));
  }
  function action(detail: Action, target: string) {
    const actionId = (detail.kind === "stop" ? "0-stop:" : "1-action:") + hash(detail);
    actionDetails.set(actionId, detail);
    return { actionId, target };
  }
  function selectionChoice(
    ownerId: string,
    detail: Extract<Action, { kind: "selection-choice" }>,
    state: AccessWindowState,
    top: number,
    source: string,
    index: number,
  ) {
    const progress = selectionProgress(state, top),
      selected = action(detail, resolve(state, top, source, index));
    selectionChoiceProgress.set(JSON.stringify([ownerId, selected.actionId]), progress);
    return selected;
  }

  function resolveSelection(
    state: AccessWindowState,
    top: number,
    source: string,
    index: number,
  ): string {
    const program = selection!.programs.get(source)!,
      ref = { physicalId: source, definitionId: program.source.definitionId };
    if (index === program.instructions.length) {
      const done = selection!.executor.finishUse(state as SelectionAccessState, ref);
      return "lost" in done && done.lost
        ? terminal(done.state, top, true)
        : decide(done.state, top);
    }
    const step =
      program.schemaVersion === "BoundSelectionAccessProgram@2"
        ? (
            selection!.executor as ReturnType<typeof createBoundSelectionAccessExecutorV2>
          ).resolutionSteps(state, ref)[index]
        : program.instructions[index];
    if (step.operation === "exile-graveyard-targets") {
      const next = selection!.executor.applyKnownStep(state, ref, index, { knownTopCount: top });
      return resolveSelection(next.state, next.knownTopCount, source, index + 1);
    }
    if (step.operation === "shuffle")
      return intern({ stage: "selection-shuffle", source, index }, state, top, (id) => ({
        id,
        kind: "decision",
        actions: (step.optional ? [false, true] : [true]).map((shuffle) => {
          spend();
          const next = selection!.executor.applyKnownStep(
            state as SelectionAccessState,
            ref,
            index,
            { knownTopCount: top, shuffle },
          );
          return selectionChoice(
            id,
            {
              kind: "selection-choice",
              physicalId: source,
              definitionId: ref.definitionId,
              index,
              top: [],
              moved: [],
              shuffle,
            },
            next.state,
            next.knownTopCount,
            source,
            index + 1,
          );
        }),
      }));
    const due = Math.min(step.count, state.library.length),
      normalized = normalizeSelectionLibraryKnowledge(state as SelectionAccessState, top);
    state = normalized.state;
    top = normalized.knownTopCount;
    if (top < due)
      return intern({ stage: "selection-observe", source, index }, state, top, (id) => {
        const groups = new Map<string, string[]>();
        for (const physicalId of selectionLibraryView(state as SelectionAccessState, top)
          .unknownPhysicalIds) {
          const key = classes.get(physicalId)!;
          groups.set(key, [...(groups.get(key) ?? []), physicalId]);
        }
        return {
          id,
          kind: "chance",
          outcomes: [...groups]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([key, members]) => {
              const take = () => {
                spend();
                const next = copy(state),
                  physicalId = [...members].sort()[0];
                next.library = [
                  ...state.library.slice(0, top),
                  physicalId,
                  ...state.library.slice(top).filter((id) => id !== physicalId),
                ];
                next.knownPhysicalIds = [...new Set([...next.knownPhysicalIds, physicalId])].sort();
                return resolveSelection(next, top + 1, source, index);
              };
              return {
                weight: members.length,
                target: chanceDemand ? deferredChanceSuccessor(id, key, state, take) : take(),
              };
            }),
        };
      });
    if (step.operation === "draw") {
      const next = selection!.executor.applyKnownStep(state as SelectionAccessState, ref, index, {
        knownTopCount: top,
      });
      if (scheduled)
        recordScheduledDraw(
          next.state,
          next.state.hand.filter((id) => !state.hand.includes(id)),
        );
      return next.lost && program.schemaVersion === "BoundSelectionAccessProgram@1"
        ? terminal(next.state, next.knownTopCount, true)
        : resolve(next.state, next.knownTopCount, source, index + 1);
    }
    const operation = step.operation;
    return intern({ stage: "selection-partition", source, index }, state, top, (id) => {
      const observed = state.library.slice(0, due),
        choices =
          program.schemaVersion === "BoundSelectionAccessProgram@2"
            ? enumerateDeclaredModalSelectionChoices(observed, (physicalId) => {
                const needed = input.events.some(
                  (e) =>
                    input.objectiveEventIds.includes(e.eventId) &&
                    e.slots.some(
                      (slot) =>
                        !slot.physicalIds.some((id) => state[slot.zone].includes(id)) &&
                        slot.physicalIds.includes(physicalId),
                    ),
                );
                return needed
                  ? 2
                  : turn!.manaPrograms.has(physicalId) || programs.has(physicalId)
                    ? 1
                    : 0;
              })
            : enumerateBoundSelectionChoices(observed, operation, input.budget.maximumEdges),
        actions = [];
      for (const choice of choices) {
        spend();
        const next = selection!.executor.applyKnownStep(state as SelectionAccessState, ref, index, {
          knownTopCount: top,
          ...choice,
        });
        actions.push(
          selectionChoice(
            id,
            {
              kind: "selection-choice",
              physicalId: source,
              definitionId: ref.definitionId,
              index,
              ...choice,
            },
            next.state,
            next.knownTopCount,
            source,
            index + 1,
          ),
        );
      }
      return { id, kind: "decision", actions };
    });
  }

  function resolveTopSelection(state: AccessWindowState, top: number, physicalId: string): string {
    const program = topSelection!.programs.get(physicalId)!,
      ref = { physicalId, definitionId: program.source.definitionId },
      due = Math.min(program.lookCount, state.library.length);
    return observeScheduledPrefix(
      state,
      top,
      due,
      "top-selection-observe",
      physicalId,
      (observed, knownTop) =>
        intern({ stage: "top-selection-choice", source: physicalId }, observed, knownTop, (id) => {
          const choices = enumerateTopSelectionChoices(
              observed.library.slice(0, due),
              Math.min(program.keepCount, due),
              input.budget.maximumEdges,
            ),
            actions = [];
          for (const choice of choices) {
            spend();
            const next = topSelection!.executor.resolve(observed as TopSelectionState, ref, {
                knownTopCount: knownTop,
                ...choice,
              }),
              selected = action(
                { kind: "top-selection-choice", ...ref, ...choice },
                decide(next.state, next.knownTopCount),
              );
            selectionChoiceProgress.set(
              JSON.stringify([id, selected.actionId]),
              selectionProgress(next.state, next.knownTopCount),
            );
            actions.push(selected);
          }
          return { id, kind: "decision", actions };
        }),
    );
  }
  function observeScheduledPrefix(
    state: AccessWindowState,
    top: number,
    due: number,
    stage: string,
    source: string,
    resume: (state: AccessWindowState, top: number) => string,
  ): string {
    const normalized = normalizeSelectionLibraryKnowledge(state as SelectionAccessState, top);
    state = normalized.state;
    top = normalized.knownTopCount;
    if (top >= due) return resume(state, top);
    return intern({ stage, source }, state, top, (id) => {
      const groups = new Map<string, string[]>();
      for (const physicalId of selectionLibraryView(state as SelectionAccessState, top)
        .unknownPhysicalIds) {
        const key = classes.get(physicalId)!;
        groups.set(key, [...(groups.get(key) ?? []), physicalId]);
      }
      return {
        id,
        kind: "chance",
        outcomes: [...groups]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([key, members]) => {
            const take = () => {
              spend();
              const next = copy(state),
                physicalId = [...members].sort()[0];
              next.library = [
                ...state.library.slice(0, top),
                physicalId,
                ...state.library.slice(top).filter((id) => id !== physicalId),
              ];
              next.knownPhysicalIds = [...new Set([...next.knownPhysicalIds, physicalId])].sort();
              return observeScheduledPrefix(next, top + 1, due, stage, source, resume);
            };
            return {
              weight: members.length,
              target: chanceDemand ? deferredChanceSuccessor(id, key, state, take) : take(),
            };
          }),
      };
    });
  }
  function enterScheduledPhase(
    initial: AccessWindowState,
    top: number,
    stage: ScheduledDrawStage,
    naturalDue: number,
  ): string {
    const state = copy(initial) as ScheduledClockState;
    if (stage === "upkeep") {
      state.scheduledHistoryTurn = state.turn;
      state.scheduledDrawHistory = [];
      state.scheduledFiredTurn = state.turn;
      state.scheduledFiredEvents = [];
    }
    state.scheduledPhase = {
      stage,
      naturalDue,
      pending: [...scheduled!.programs]
        .filter(
          ([id, p]) =>
            p.stage === stage &&
            state.battlefield.includes(id) &&
            state.permanents[id].enteredTurn < state.turn,
        )
        .map(([id]) => id)
        .sort(),
    };
    return continueScheduledPhase(state, top);
  }
  function continueScheduledPhase(state: AccessWindowState, top: number): string {
    const current = state as ScheduledClockState,
      clock = current.scheduledPhase!;
    if (!clock.pending.length) {
      if (clock.stage === "upkeep") {
        if (!clock.naturalDue) return enterScheduledPhase(state, top, "first-main", 0);
        const next = copy(state) as ScheduledClockState;
        next.scheduledPhase = { stage: "natural-draw", pending: [], naturalDue: 0 };
        return draw(next, top, clock.naturalDue, null, -2);
      }
      if (clock.stage === "draw-step") return enterScheduledPhase(state, top, "first-main", 0);
      if (clock.stage === "first-main") {
        const next = copy(state) as ScheduledClockState;
        next.scheduledPhase = { stage: "main", pending: [], naturalDue: 0 };
        return decide(next, top);
      }
      fail("Unknown scheduled stage continuation");
    }
    return intern({ stage: "scheduled-trigger-order" }, state, top, (id) => ({
      id,
      kind: "decision",
      actions: clock.pending.map((physicalId) => {
        spend();
        const p = scheduled!.programs.get(physicalId)!,
          next = copy(state) as ScheduledClockState;
        next.scheduledPhase = {
          ...clock,
          pending: clock.pending.filter((id) => id !== physicalId),
        };
        const ref = { physicalId, definitionId: p.source.definitionId },
          started = scheduled!.executor.beginTrigger(next, ref, {
            stage: clock.stage as ScheduledDrawStage,
            turn: next.turn,
          });
        if (started.transitions.length !== 1)
          fail("Scheduled queue and bound trigger eligibility disagree");
        return action(
          { kind: "scheduled-trigger", ...ref },
          resolveScheduledTrigger(started.transitions[0].state, top, physicalId, 0),
        );
      }),
    }));
  }
  function finishScheduled(state: AccessWindowState, top: number, source: string): string {
    const p = scheduled!.programs.get(source)!,
      done = scheduled!.executor.finishTrigger(state as ScheduledDrawState, {
        physicalId: source,
        definitionId: p.source.definitionId,
      });
    return done.lostAfterResolution
      ? terminal(done.state, top, true)
      : continueScheduledPhase(done.state, top);
  }
  function perCardChoices(state: AccessWindowState, top: number, source: string): string {
    const p = scheduled!.programs.get(source)!,
      ref = { physicalId: source, definitionId: p.source.definitionId },
      due = Math.min(p.perCardProgram!.additionalDraws, state.library.length);
    return observeScheduledPrefix(
      state,
      top,
      due,
      "scheduled-per-card-observe",
      source,
      (observed, known) =>
        intern({ stage: "scheduled-per-card-choice", source }, observed, known, (id) => {
          const history = (observed as ScheduledClockState).scheduledDrawHistory ?? [],
            eligible = [
              ...new Set([
                ...observed.hand.filter((id) => history.includes(id)),
                ...observed.library.slice(0, due),
              ]),
            ],
            priority = (physicalId: string) =>
              input.events.some(
                (e) =>
                  input.objectiveEventIds.includes(e.eventId) &&
                  e.slots.some((slot) => slot.physicalIds.includes(physicalId)),
              )
                ? 2
                : turn!.manaPrograms.has(physicalId) || programs.has(physicalId)
                  ? 1
                  : 0;
          const count = Math.min(p.perCardProgram!.chosenCards, eligible.length);
          if (count > 2) fail("Declared per-card proposal policy supports at most two choices");
          const ranked = eligible.map((physicalId, index) => ({
              physicalId,
              index,
              rank: priority(physicalId),
            })),
            low = [...ranked]
              .sort((a, b) => a.rank - b.rank || a.index - b.index)
              .map((r) => r.physicalId),
            high = [...ranked]
              .sort((a, b) => b.rank - a.rank || a.index - b.index)
              .map((r) => r.physicalId),
            pairs = [
              ...new Map(
                [eligible.slice(0, count), low.slice(0, count), high.slice(0, count)].map((ids) => [
                  hash(ids),
                  ids,
                ]),
              ).values(),
            ],
            choices = new Map<
              string,
              Array<{ physicalId: string; action: "pay-life" | "return-top" }>
            >();
          for (const pair of pairs)
            for (const ids of count === 2 ? [pair, [...pair].reverse()] : [pair])
              for (let mask = 0; mask < 2 ** count; mask++) {
                const cards = ids.map((physicalId, index) => ({
                  physicalId,
                  action: ((mask >> index) & 1 ? "pay-life" : "return-top") as
                    "pay-life" | "return-top",
                }));
                if (
                  cards.filter((c) => c.action === "pay-life").length *
                    p.perCardProgram!.lifePerKeptCard >
                  observed.life
                )
                  continue;
                choices.set(hash(cards), cards);
              }
          const actions = [...choices.values()].map((cards) => {
            spend();
            const next = scheduled!.executor.resolvePerCardChoice(
                observed as ScheduledDrawState,
                ref,
                { knownTopCount: known, choice: { draw: true, cards } },
              ),
              selected = action(
                { kind: "scheduled-per-card", physicalId: source, cards },
                finishScheduled(next.state, next.knownTopCount, source),
              );
            return scheduledRank(id, selected, [
              next.state.life > remainingScheduledLoss(next.state) ? 1 : 0,
              actualGoalProgress(next.state),
              next.state.life,
              ...selectionProgress(next.state, next.knownTopCount),
            ]);
          });
          if (actions.length > input.budget.maximumEdges)
            fail("Scheduled per-card proposal capacity exceeded");
          return { id, kind: "decision", actions };
        }),
    );
  }
  function resolveScheduledTrigger(
    state: AccessWindowState,
    top: number,
    source: string,
    index: number,
  ): string {
    const p = scheduled!.programs.get(source)!,
      ref = { physicalId: source, definitionId: p.source.definitionId };
    if (p.kind === "per-card")
      return intern({ stage: "scheduled-optional-draw", source }, state, top, (id) => ({
        id,
        kind: "decision",
        actions: [false, true].map((take) => {
          spend();
          const target = take
              ? perCardChoices(state, top, source)
              : (() => {
                  const next = scheduled!.executor.resolvePerCardChoice(
                    state as ScheduledDrawState,
                    ref,
                    { knownTopCount: top, choice: { draw: false, cards: [] } },
                  );
                  return finishScheduled(next.state, next.knownTopCount, source);
                })(),
            selected = action(
              { kind: "scheduled-optional-draw", physicalId: source, draw: take },
              target,
            ),
            prefer =
              state.library.length >= p.perCardProgram!.additionalDraws &&
              !input.events.some(
                (e) => input.objectiveEventIds.includes(e.eventId) && achieved(e, state),
              );
          return scheduledRank(id, selected, [Number(take === prefer), 0, 0, 0]);
        }),
      }));
    if (index === p.instructions.length) return finishScheduled(state, top, source);
    const step = p.instructions[index];
    if (step.operation === "lose-life") {
      const next = scheduled!.executor.applyKnownStep(state as ScheduledDrawState, ref, index, {
        knownTopCount: top,
      });
      return resolveScheduledTrigger(next.state, next.knownTopCount, source, index + 1);
    }
    const due = Math.min(step.count, state.library.length);
    return observeScheduledPrefix(
      state,
      top,
      due,
      "scheduled-fixed-observe",
      source,
      (observed, known) => {
        const next = scheduled!.executor.applyKnownStep(
          observed as ScheduledDrawState,
          ref,
          index,
          { knownTopCount: known },
        );
        return resolveScheduledTrigger(next.state, next.knownTopCount, source, index + 1);
      },
    );
  }
  function resolveAttachmentDraw(
    state: AccessWindowState,
    top: number,
    physicalId: string,
  ): string {
    const p = attachment!.programs.get(physicalId)!,
      ref = { physicalId, definitionId: p.source.definitionId },
      due = Math.min(p.drawCount, state.library.length);
    return observeScheduledPrefix(
      state,
      top,
      due,
      "attachment-death-draw-observe",
      physicalId,
      (observed, known) => {
        const result = attachment!.executor.resolveKnownDraw(observed as AttachmentDrawState, ref, {
          knownTopCount: known,
        });
        recordScheduledDraw(result.state, result.drawn);
        const done = attachment!.executor.finishUse(result.state, ref);
        return done.lostAfterResolution
          ? terminal(done.state, result.knownTopCount, true)
          : decide(done.state, result.knownTopCount);
      },
    );
  }
  function draw(
    state: AccessWindowState,
    top: number,
    left: number,
    source: string | null,
    instruction: number,
  ): string {
    spend();
    if (selection) {
      const normalized = normalizeSelectionLibraryKnowledge(state as SelectionAccessState, top);
      state = normalized.state;
      top = normalized.knownTopCount;
    }
    if (!left)
      return source === null
        ? scheduled && instruction === -2
          ? enterScheduledPhase(state, top, "draw-step", 0)
          : decide(state, top)
        : resolve(state, top, source, instruction + 1);
    // Remaining observations are a capacity bound, never knowledge of their
    // outcomes. Only collapse an all-zero reward vector: auxiliary events keep
    // their literal draw paths even when the declared objective is impossible.
    if (
      turn?.resourceEquivalence &&
      !programs.size &&
      !topSelection?.programs.size &&
      input.events.length === input.objectiveEventIds.length &&
      input.events.every((event) => !canEverAchieve(event, state, left))
    )
      return terminal(state, top, true);
    if (!state.library.length) return terminal(state, top, true);
    const take = (id: string) => {
      const next = copy(state);
      next.library.splice(next.library.indexOf(id), 1);
      next.hand.push(id);
      if (scheduled) recordScheduledDraw(next, [id]);
      next.knownPhysicalIds = [...new Set([...next.knownPhysicalIds, id])].sort();
      return draw(next, top ? top - 1 : 0, left - 1, source, instruction);
    };
    if (top) return take(state.library[0]);
    return intern({ stage: "draw", left, source, instruction }, state, top, (id) => {
      const groups = new Map<string, string[]>();
      for (const card of selection
        ? selectionLibraryView(state as SelectionAccessState, top).unknownPhysicalIds
        : state.library)
        groups.set(classes.get(card)!, [...(groups.get(classes.get(card)!) ?? []), card]);
      const outcomes = [...groups]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, members]) => ({
          weight: members.length,
          target: chanceDemand
            ? deferredChanceSuccessor(id, key, state, () => take([...members].sort()[0]))
            : take([...members].sort()[0]),
        }));
      if (!turn?.resourceEquivalence) return { id, kind: "chance", outcomes };
      const byTarget = new Map<string, number>();
      for (const outcome of outcomes)
        byTarget.set(outcome.target, (byTarget.get(outcome.target) ?? 0) + outcome.weight);
      return {
        id,
        kind: "chance",
        outcomes: [...byTarget]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([target, weight]) => ({ target, weight })),
      };
    });
  }
  function resolve(state: AccessWindowState, top: number, source: string, index: number): string {
    spend();
    const program = programs.get(source)!;
    if (
      program.schemaVersion === "BoundSelectionAccessProgram@1" ||
      program.schemaVersion === "BoundSelectionAccessProgram@2"
    )
      return resolveSelection(state, top, source, index);
    if (index === program.instructions.length) {
      const next = copy(state);
      next.graveyard.push(source);
      return decide(next, top);
    }
    const step = program.instructions[index];
    if (step.operation === "draw") return draw(state, top, step.count, source, index);
    return intern({ stage: "choice", source, index }, state, top, (id) => {
      const groups = new Map<string, string[]>();
      for (const card of state.hand) {
        const match = matchesAccessHandChoice(step.selector!, facts.get(cards.get(card)!)!, {
          sourceOracleId: program.source.oracleId,
          sourcePhysicalId: source,
          targetPhysicalId: card,
        });
        if (match === null) fail("Unsupported hand selection");
        if (match)
          groups.set(classes.get(card)!, [...(groups.get(classes.get(card)!) ?? []), card]);
      }
      for (const members of groups.values()) members.sort();
      const keys = [...groups.keys()].sort(),
        due = Math.min(
          step.count,
          [...groups.values()].reduce((sum, group) => sum + group.length, 0),
        );
      const actions: Array<{ actionId: string; target: string }> = [];
      function select(pattern: string[], selected: string[]) {
        spend();
        if (pattern.length === due) {
          const next = copy(state);
          next.hand = next.hand.filter((id) => !selected.includes(id));
          if (step.operation === "discard") next.graveyard.push(...selected);
          else next.library.unshift(...selected);
          actions.push(
            action(
              {
                kind: "choose",
                definitionId: step.definitionId,
                locator: step.locator,
                classes: pattern,
              },
              resolve(
                next,
                top + (step.operation === "move-zone" ? selected.length : 0),
                source,
                index + 1,
              ),
            ),
          );
          if (actions.length > (chanceDemand ? input.budget.maximumEdges : 128))
            fail("Access choice action budget exceeded");
          return;
        }
        for (const key of keys) {
          if (step.operation === "discard" && pattern.length && key < pattern[pattern.length - 1])
            continue;
          const used = pattern.filter((item) => item === key).length,
            candidate = groups.get(key)![used];
          if (candidate) select([...pattern, key], [...selected, candidate]);
        }
      }
      select([], []);
      return { id, kind: "decision", actions };
    });
  }
  function activePermission(state: AccessWindowState, physicalId: string) {
    return (state as PermissionState).permissionWindows?.find(
      (window) =>
        window.expiresTurn >= (state as ManaWindowState).turn &&
        window.grant.grantedPhysicalIds.includes(physicalId) &&
        !window.consumedPhysicalIds.includes(physicalId),
    );
  }
  function resolvePermission(
    state: AccessWindowState,
    top: number,
    physicalId: string,
    payment: { mana: AccessWindowState["mana"]; life: number },
    selected: string[] = [],
  ): string {
    const program = turn!.permissionSources!.get(physicalId)!,
      amount = Math.min(program.nominalExileCount, state.library.length);
    if (selected.length === amount) {
      return intern(
        { stage: "permission-grant", physicalId, selected, payment },
        state,
        top,
        (id) => {
          const grantCount = Math.min(program.nominalGrantCount, selected.length),
            alternatives: Array<string[] | null> = [];
          if (program.nominalGrantCount >= program.nominalExileCount) alternatives.push(null);
          else {
            function choose(offset: number, members: string[]) {
              spend();
              if (members.length === grantCount) {
                alternatives.push(members);
                if (alternatives.length > (chanceDemand ? input.budget.maximumEdges : 128))
                  fail("Permission choice budget exceeded");
                return;
              }
              for (
                let index = offset;
                index <= selected.length - (grantCount - members.length);
                index++
              )
                choose(index + 1, [...members, selected[index]]);
            }
            choose(0, []);
          }
          const ready = copy(state);
          ready.library = [...selected, ...state.library.filter((id) => !selected.includes(id))];
          const actions: Array<{ actionId: string; target: string }> = [];
          for (const members of alternatives) {
            const result = (
              chanceDemand ? executeResourceAccessGrantV2 : executeResourceAccessGrant
            )(
              basic,
              ready,
              { physicalId, definitionId: program.definitionId, locator: program.locator },
              {
                turn: (state as ManaWindowState).turn,
                controllerTurn: true,
                stackEmpty: true,
                hasPriority: true,
              },
              members,
              turn!.rules!,
            );
            if (result.unsupported)
              fail("Unsupported shared permission source resolution: " + result.reason);
            for (const row of result.transitions) {
              if (hash([row.state.mana, row.state.life]) !== hash([payment.mana, payment.life]))
                continue;
              const next = row.state as PermissionState;
              if (selection)
                (next as SelectionAccessState).selectionBottomPhysicalIds = (
                  (state as SelectionAccessState).selectionBottomPhysicalIds ?? []
                ).filter((id) => next.library.includes(id));
              next.permissionWindows = [
                ...(next.permissionWindows ?? []),
                {
                  grant: row.grant,
                  consumedPhysicalIds: [],
                  expiresTurn:
                    row.grant.createdTurn +
                    (row.grant.permissionDeadline === "next-controller-turn-end" ? 1 : 0),
                },
              ];
              actions.push(
                action(
                  {
                    kind: "choose",
                    definitionId: program.definitionId,
                    locator: program.locator,
                    classes: (members ?? selected).map((id) => classes.get(id)!),
                  },
                  decide(next, Math.max(0, top - selected.length)),
                ),
              );
            }
          }
          if (!actions.length) fail("Permission source payment or resolution became inconsistent");
          return { id, kind: "decision", actions };
        },
      );
    }
    return intern(
      { stage: "permission-reveal", physicalId, selected, payment },
      state,
      top,
      (id) => {
        const bottom = selection
            ? ((state as SelectionAccessState).selectionBottomPhysicalIds ?? [])
            : [],
          remaining = state.library.filter((id) => !selected.includes(id) && !bottom.includes(id));
        if (selected.length < top)
          return {
            id,
            kind: "chance",
            outcomes: [
              {
                weight: 1,
                target: resolvePermission(state, top, physicalId, payment, [
                  ...selected,
                  state.library[selected.length],
                ]),
              },
            ],
          };
        if (bottom.length && selected.length >= state.library.length - bottom.length)
          return {
            id,
            kind: "chance",
            outcomes: [
              {
                weight: 1,
                target: resolvePermission(state, top, physicalId, payment, [
                  ...selected,
                  bottom[selected.length - (state.library.length - bottom.length)],
                ]),
              },
            ],
          };
        const groups = new Map<string, string[]>();
        for (const member of remaining) {
          const key = classes.get(member)!,
            group = groups.get(key) ?? [];
          group.push(member);
          groups.set(key, group);
        }
        return {
          id,
          kind: "chance",
          outcomes: [...groups]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([key, members]) => ({
              weight: members.length,
              target: chanceDemand
                ? deferredChanceSuccessor(id, key, state, () =>
                    resolvePermission(state, top, physicalId, payment, [
                      ...selected,
                      [...members].sort()[0],
                    ]),
                  )
                : resolvePermission(state, top, physicalId, payment, [
                    ...selected,
                    members.sort()[0],
                  ]),
            })),
        };
      },
    );
  }
  function decide(state: AccessWindowState, top: number): string {
    if (turn && !(state as ManaWindowState).turn)
      return advanceTurn(state as ManaWindowState, top, []);
    if (dynamics)
      state = reconcileDynamicTutorState(
        basic,
        state as DynamicTutorState,
        state as DynamicTutorState,
      );
    if (equipment?.programs.size)
      state = equipment.executor.settleAttachments(state as EquipmentProtectionState);
    if (
      turn?.resourceEquivalence &&
      input.events
        .filter((event) => input.objectiveEventIds.includes(event.eventId))
        .every((event) => !canEverAchieve(event, state))
    )
      return terminal(state, top);
    // Stop wins every tie. If the union is already true, later optional casts
    // cannot improve its probability beyond one; this is an exact policy prune.
    if (
      input.events.some(
        (event) => input.objectiveEventIds.includes(event.eventId) && achieved(event, state),
      )
    )
      return terminal(state, top);
    if (turn?.resourceEquivalence && !programs.size && !topSelection?.programs.size) {
      // No draws or searches occur within this phase's resource closure.
      // Enumerate deterministic legal resource transitions locally, retaining
      // every reachable reward vector and one real action sequence per vector.
      // Local expansion still consumes the declared compiler-operation budget.
      return intern({ stage: "deterministic-suffix" }, state, top, (id) => {
        const actions = [action({ kind: "stop" }, terminal(state, top))];
        const rewards = new Set([
          hash(
            input.events
              .filter((event) => achieved(event, state))
              .map((event) => event.eventId)
              .sort(),
          ),
        ]);
        // Free tap-only actions commute physically. Ordering is safe before
        // any objective's slots match, or when all reward predicates coincide.
        // Otherwise an earlier first achievement could hide an auxiliary
        // reward vector. Sacrifices and other actions always end the block.
        // Revisit a state when a less restrictive block boundary is found.
        const visited = new Map<
          string,
          {
            afterFree: string;
            achievedEventIds: string[];
            canOrder: boolean;
            demand: AccessWindowState["mana"];
          }
        >();
        type Uses = Extract<Action, { kind: "deterministic-suffix" }>["uses"];
        const boundaries = new Map<
          string,
          { state: ManaWindowState; uses: Uses; pendingDraws: number }
        >();
        const boundaryInputs = new Set<string>();
        const protectedSources = new Set(
          input.events.flatMap((event) => event.slots.flatMap((slot) => slot.physicalIds)),
        );
        const sourceOrder = [...turn.manaPrograms.keys()],
          protectedOrder = [...protectedSources].sort();
        const closureKey = hash({
          sources: sourceOrder.map((source) => ({
            source,
            zone: zones.find((zone) => state[zone].includes(source)),
            permanent: (state as ManaWindowState).permanents[source]
              ? permanentResource(state, source)
              : null,
          })),
          protectedZones: protectedOrder.map((source) =>
            zones.find((zone) => state[zone].includes(source)),
          ),
          mana: state.mana,
          life: state.life,
          phase: state.phase,
          landsPlayedThisTurn: (state as ManaWindowState).landsPlayedThisTurn,
        });
        const resourceFrames: Array<{
          state: ManaWindowState;
          uses: Uses;
          achievedEventIds: string[];
        }> = [];
        function boundary(current: ManaWindowState, uses: Uses) {
          if (current.turn >= turn!.byTurn) return;
          if (
            [...turn!.manaPrograms].some(([source, program]) => {
              if (!current.hand.includes(source) || protectedSources.has(source)) return false;
              const free =
                program.sourceKind === "land"
                  ? !current.landsPlayedThisTurn
                  : program.sourceKind === "permanent" && program.deploymentCost === "{0}";
              if (!free) return false;
              const face = facts
                .get(cards.get(source)!)!
                .faces.find((face) => face.faceIndex === program.faceIndex)!;
              return (
                !face.supertypes.includes("Legendary") ||
                [...turn!.manaPrograms].filter(
                  ([otherSource, other]) =>
                    other.sourceKind !== "ritual" &&
                    facts
                      .get(cards.get(otherSource)!)!
                      .faces.find((candidate) => candidate.faceIndex === other.faceIndex)!.name ===
                      face.name,
                ).length === 1
              );
            })
          )
            return;
          // With no access program or outside effects, an unused land play or
          // truly free permanent only adds future resources and frees hand space.
          // All deployment choices remain in explore(); event-slot cards and
          // name conflicts are excluded from this dominance proof.
          // Cleanup/untap discards floating mana and tap history. Do not repeat
          // identical discard choices for histories with the same next frame.
          const observation = observe(current, top);
          const boundaryKey = hash({
            ...observation,
            manaEquivalence: manaEquivalence({ W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 }),
            landsPlayedThisTurn: 0,
            permanentResources: observation.permanentResources?.map((resource) => ({
              ...resource,
              tapped: false,
              readyToTap: true,
            })),
          });
          if (boundaryInputs.has(boundaryKey)) return;
          boundaryInputs.add(boundaryKey);
          const groups = new Map<string, string[]>();
          for (const physicalId of current.hand) {
            const key = classes.get(physicalId)!;
            groups.set(key, [...(groups.get(key) ?? []), physicalId].sort());
          }
          const due = Math.max(0, current.hand.length - 7);
          // These cards have no transition, selector, payment or event role in
          // the closed grammar. Discarding them first weakly dominates losing
          // a future resource/component; the remaining real choices are kept.
          const inert = current.hand
            .filter((source) => !turn!.manaPrograms.has(source) && !protectedSources.has(source))
            .sort();
          const forced = inert.slice(0, due),
            forcedSet = new Set(forced);
          for (const [key, members] of groups)
            groups.set(
              key,
              members.filter((source) => !forcedSet.has(source)),
            );
          const keys = [...groups.keys()].sort();
          function cleanup(pattern: string[], selected: string[]) {
            spend();
            if (selected.length === due) {
              const prepared = turn!.executor.prepareNextTurn(current, selected);
              if (prepared.unsupported)
                fail("Unsupported deterministic phase boundary: " + prepared.reason);
              for (const next of prepared.transitions) {
                const key = hash([observe(next, top), prepared.pendingNaturalDraws]);
                if (!boundaries.has(key))
                  boundaries.set(key, {
                    state: next,
                    pendingDraws: prepared.pendingNaturalDraws,
                    uses: [
                      ...uses,
                      {
                        action: { kind: "begin-next-turn", discardPhysicalIds: selected },
                        remainingMana: next.mana,
                        life: next.life,
                      },
                    ],
                  });
              }
              return;
            }
            for (const key of keys) {
              if (pattern.length && key < pattern[pattern.length - 1]) continue;
              const physicalId = groups.get(key)![pattern.filter((item) => item === key).length];
              if (physicalId) cleanup([...pattern, key], [...selected, physicalId]);
            }
          }
          cleanup([], forced);
        }
        function explore(
          current: ManaWindowState,
          uses: Extract<Action, { kind: "deterministic-suffix" }>["uses"],
          afterFree = "",
        ) {
          spend();
          const key = hash(observe(current, top));
          const previous = visited.get(key);
          if (previous !== undefined && previous.afterFree <= afterFree) return;
          const assessments = previous
            ? []
            : input.events.map((event) => ({
                eventId: event.eventId,
                ...assessEvent(event, current),
              }));
          const achievedEventIds =
            previous?.achievedEventIds ??
            assessments
              .filter((event) => event.achieved)
              .map((event) => event.eventId)
              .sort();
          const canOrder =
            previous?.canOrder ??
            (interchangeableRewards ||
              !assessments.some(
                (event) => event.slotsMatched && input.objectiveEventIds.includes(event.eventId),
              ));
          const demand = previous?.demand ?? currentPhaseDemand(current);
          visited.set(key, { afterFree, achievedEventIds, canOrder, demand });
          if (previous === undefined)
            resourceFrames.push({ state: current, uses, achievedEventIds });
          if (achievedEventIds.some((event) => input.objectiveEventIds.includes(event))) return;
          const seen = new Set<string>();
          for (const [source, program] of turn!.manaPrograms) {
            const permanent = current.permanents[source];
            const choices = current.hand.includes(source)
              ? (
                  program.sourceKind === "ritual"
                    ? current.phase === "main" || program.instant
                    : current.phase === "main" &&
                      (program.sourceKind !== "land" || !current.landsPlayedThisTurn)
                )
                ? [
                    {
                      kind:
                        program.sourceKind === "ritual"
                          ? ("cast-ritual" as const)
                          : ("deploy" as const),
                      physicalId: source,
                      faceIndex: program.faceIndex,
                    },
                  ]
                : []
              : permanent
                ? program.modes
                    .filter(
                      (mode) =>
                        !mode.tap ||
                        (!permanent.tapped &&
                          (!program.creature ||
                            program.haste ||
                            permanent.controllerSinceTurn < current.turn)),
                    )
                    .map((mode) => ({
                      kind: "activate" as const,
                      physicalId: source,
                      modeId: mode.modeId,
                    }))
                : [];
            for (const use of choices) {
              const mode =
                use.kind === "activate"
                  ? program.modes.find((mode) => mode.modeId === use.modeId)!
                  : null;
              const freeActivation =
                canOrder &&
                mode !== null &&
                mode.tap &&
                !mode.sacrifice &&
                mode.costStrings.every((cost) => /^(?:\{0\})*$/.test(cost));
              // Equal source identities are permitted: tapping and then
              // sacrificing one source need not commute with each other.
              if (
                freeActivation
                  ? source < afterFree || (previous !== undefined && source >= previous.afterFree)
                  : previous !== undefined
              )
                continue;
              const costs = mode
                ? mode.costStrings
                : program.sourceKind === "land"
                  ? []
                  : [program.deploymentCost!];
              if (!canPay(costs, current)) continue;
              spend();
              const result = turn!.executor.execute(current, use);
              if (result.unsupported)
                fail("Unsupported deterministic suffix transition: " + result.reason);
              for (const next of result.transitions) {
                if (
                  !turn?.permanentTutors &&
                  use.kind === "activate" &&
                  !program.modes.find((mode) => mode.modeId === use.modeId)!.sacrifice &&
                  next.life === current.life &&
                  MANA_COLORS.every(
                    (color) =>
                      Math.min(next.mana[color], demand[color]) ===
                      Math.min(current.mana[color], demand[color]),
                  )
                )
                  continue;
                const successor = hash([observe(next, top), freeActivation ? source : ""]);
                if (seen.has(successor)) continue;
                seen.add(successor);
                explore(
                  next,
                  [...uses, { action: use, remainingMana: next.mana, life: next.life }],
                  freeActivation ? source : "",
                );
              }
            }
          }
        }
        const cached = closureCache.get(closureKey);
        if (cached) {
          resourceClosureCache.hits++;
          closureCache.delete(closureKey);
          closureCache.set(closureKey, cached);
          for (const shape of cached) {
            spend();
            const current = copy(state) as ManaWindowState;
            for (const zone of zones)
              if (zone !== "library")
                current[zone] = current[zone].filter((source) => !turn.manaPrograms.has(source));
            current.permanents = {};
            for (let index = 0; index < sourceOrder.length; index++) {
              const source = sourceOrder[index],
                zone = shape.sourceZones[index];
              if (zone !== "library") current[zone].push(source);
              if (zone === "battlefield") {
                const prior = (state as ManaWindowState).permanents[source];
                current.permanents[source] = {
                  faceIndex: shape.permanents[source].faceIndex,
                  enteredTurn: prior?.enteredTurn ?? current.turn,
                  controllerSinceTurn: prior?.controllerSinceTurn ?? current.turn,
                  tapped: shape.permanents[source].tapped,
                };
              }
            }
            current.mana = { ...shape.mana };
            current.life = shape.life;
            current.landsPlayedThisTurn = shape.landsPlayedThisTurn;
            resourceFrames.push({
              state: current,
              uses: shape.uses,
              achievedEventIds: shape.achievedEventIds,
            });
          }
        } else {
          resourceClosureCache.computations++;
          explore(state as ManaWindowState, []);
          if (
            resourceFrames.length <= RESOURCE_EQUIVALENCE_POLICY.localClosureCache.maximumShapes
          ) {
            const shapes = resourceFrames.map(({ state: current, uses, achievedEventIds }) => ({
              sourceZones: sourceOrder.map((source) =>
                zones.find((zone) => current[zone].includes(source))!,
              ),
              mana: current.mana,
              life: current.life,
              landsPlayedThisTurn: current.landsPlayedThisTurn,
              uses,
              achievedEventIds,
              permanents: Object.fromEntries(
                Object.entries(current.permanents).map(([source, permanent]) => [
                  source,
                  { faceIndex: permanent.faceIndex, tapped: permanent.tapped },
                ]),
              ),
            }));
            while (
              closureCache.size >= RESOURCE_EQUIVALENCE_POLICY.localClosureCache.maximumEntries ||
              resourceClosureCache.storedShapes + shapes.length >
                RESOURCE_EQUIVALENCE_POLICY.localClosureCache.maximumShapes
            ) {
              spend();
              const [oldKey, oldShapes] = closureCache.entries().next().value!;
              closureCache.delete(oldKey);
              resourceClosureCache.storedShapes -= oldShapes.length;
              resourceClosureCache.evictions++;
            }
            closureCache.set(closureKey, shapes);
            resourceClosureCache.storedShapes += shapes.length;
          }
        }
        let immediateObjective = false;
        const pendingBoundaries: typeof resourceFrames = [];
        for (const { state: current, uses, achievedEventIds: achievedIds } of resourceFrames) {
          spend();
          const reward = hash(achievedIds);
          if (!rewards.has(reward)) {
            rewards.add(reward);
            actions.push(action({ kind: "deterministic-suffix", uses }, terminal(current, top)));
            if (actions.length > (chanceDemand ? input.budget.maximumEdges : 128))
              fail("Deterministic suffix action budget exceeded");
          }
          if (achievedIds.some((event) => input.objectiveEventIds.includes(event)))
            immediateObjective = true;
          else pendingBoundaries.push({ state: current, uses, achievedEventIds: achievedIds });
        }
        // A local legal witness already makes the union certain. Future chance
        // branches cannot improve it; retain all local reward choices under the
        // same observed policy rather than expanding an irrelevant later draw.
        if (immediateObjective) return { id, kind: "decision", actions };
        for (const { state: current, uses } of pendingBoundaries) boundary(current, uses);
        const unprotected = [...turn.manaPrograms.keys()].filter(
          (source) => !protectedSources.has(source),
        );
        const frames = [...boundaries.values()].map((boundary, index) => ({
          ...boundary,
          index,
          protectedZones: hash(
            protectedOrder.map((source) =>
              zones.find((zone) => boundary.state[zone].includes(source)),
            ),
          ),
          resources: unprotected.map((source) =>
            boundary.state.battlefield.includes(source)
              ? 2
              : boundary.state.hand.includes(source)
                ? 1
                : 0,
          ),
        }));
        const frontier = maximalIntegerResourceIndices(
          frames.map((frame) => [frame.state.life, ...frame.resources]),
          frames.map((frame) => frame.protectedZones),
          spend,
        );
        for (const index of frontier) {
          const next = frames[index];
          // After cleanup and untap, extra unprotected sources can be ignored
          // or used later; this grammar has no forced permanent/hand effects.
          // A source sacrificed to deploy another is a genuine tradeoff, so
          // its lower availability prevents that frame from dominating.
          actions.push(
            action(
              { kind: "deterministic-suffix", uses: next.uses },
              draw(next.state, top, next.pendingDraws, null, -2),
            ),
          );
          if (actions.length > (chanceDemand ? input.budget.maximumEdges : 128))
            fail("Deterministic phase boundary action budget exceeded");
        }
        return { id, kind: "decision", actions };
      });
    }
    return intern({ stage: "opportunity" }, state, top, (id) => {
      const actions = [action({ kind: "stop" }, terminal(state, top))];
      if (topSelection)
        for (const [physicalId, p] of topSelection.programs) {
          if (state.hand.includes(physicalId)) {
            const ref = { physicalId, definitionId: p.source.definitionId };
            for (const row of topSelection.executor.beginUse(state as TopSelectionState, ref)
              .transitions) {
              spend();
              actions.push(
                action(
                  {
                    kind: "top-selection-cast",
                    ...ref,
                    remainingMana: row.state.mana,
                    life: row.state.life,
                  },
                  resolveTopSelection(row.state, top, physicalId),
                ),
              );
            }
          }
        }
      if (equipment) {
        const current = state as EquipmentProtectionState,
          { protectionPreparationHistory: _history, ...observed } = observe(state, top),
          fingerprint = hash(observed),
          history = [...(current.protectionPreparationHistory ?? []), fingerprint];
        for (const [physicalId] of equipment.programs) {
          if (state.hand.includes(physicalId))
            for (const row of equipment.executor.deploy(current, { physicalId }).transitions) {
              spend();
              actions.push(
                action(
                  {
                    kind: "equipment-deploy",
                    physicalId,
                    remainingMana: row.state.mana,
                    life: row.state.life,
                  },
                  decide(row.state, top),
                ),
              );
            }
          if (state.battlefield.includes(physicalId))
            for (const targetPhysicalId of state.battlefield) {
              const f = facts.get(cards.get(targetPhysicalId)!)!,
                p = (state as ManaWindowState).permanents[targetPhysicalId];
              if (!f.faces.find((f) => f.faceIndex === p.faceIndex)!.cardTypes.includes("Creature"))
                continue;
              for (const row of equipment.executor.equip(current, { physicalId, targetPhysicalId })
                .transitions) {
                spend();
                const { protectionPreparationHistory: _prior, ...nextObserved } = observe(
                  row.state,
                  top,
                );
                if (history.includes(hash(nextObserved))) continue;
                row.state.protectionPreparationHistory = history;
                actions.push(
                  action(
                    {
                      kind: "equipment-equip",
                      physicalId,
                      targetPhysicalId,
                      remainingMana: row.state.mana,
                      life: row.state.life,
                    },
                    decide(row.state, top),
                  ),
                );
              }
            }
          if (actions.length > input.budget.maximumEdges)
            fail("Equipment preparation action capacity exceeded");
        }
      }
      if (attachment)
        for (const [physicalId, p] of attachment.programs) {
          const ref = { physicalId, definitionId: p.source.definitionId };
          if (state.hand.includes(physicalId))
            for (const next of attachment.executor.deploy(state as AttachmentDrawState, ref)
              .transitions) {
              spend();
              actions.push(
                action(
                  {
                    kind: "attachment-deploy",
                    ...ref,
                    remainingMana: next.state.mana,
                    life: next.state.life,
                  },
                  decide(next.state, top),
                ),
              );
            }
          if (state.battlefield.includes(physicalId) && state.library.length >= p.drawCount)
            for (const [targetPhysicalId, mana] of turn!.manaPrograms) {
              if (!mana.creature || !state.battlefield.includes(targetPhysicalId)) continue;
              if (
                equipment?.executor.inspectProtection(state as EquipmentProtectionState, {
                  targetPhysicalId,
                  threatIsTargeted: true,
                  threatController: "you",
                }).protected
              )
                continue;
              const reason = attachment.executor.targetReason(
                state as AttachmentDrawState,
                targetPhysicalId,
                p,
              );
              if (reason?.startsWith("unsupported-"))
                fail("Unsupported declared equipment target: " + reason);
              if (reason) continue;
              for (const next of attachment.executor.prepareDeathDraw(
                state as AttachmentDrawState,
                { ...ref, targetPhysicalId },
              ).transitions) {
                spend();
                actions.push(
                  action(
                    {
                      kind: "attachment-equip",
                      ...ref,
                      targetPhysicalId,
                      remainingMana: next.state.mana,
                      life: next.state.life,
                    },
                    resolveAttachmentDraw(next.state, top, physicalId),
                  ),
                );
              }
            }
          if (actions.length > input.budget.maximumEdges)
            fail("Attachment source action capacity exceeded");
        }
      if (scheduled)
        for (const [physicalId, p] of scheduled.programs) {
          if (!state.hand.includes(physicalId)) continue;
          for (const next of scheduled.executor.deploy(state as ScheduledDrawState, {
            physicalId,
            definitionId: p.source.definitionId,
          }).transitions) {
            spend();
            actions.push(
              action(
                {
                  kind: "scheduled-deploy",
                  physicalId,
                  definitionId: p.source.definitionId,
                  remainingMana: next.state.mana,
                  life: next.state.life,
                },
                decide(next.state, top),
              ),
            );
            if (actions.length > input.budget.maximumEdges)
              fail("Scheduled deployment action capacity exceeded");
          }
        }
      if (
        turn?.resourceEquivalence &&
        state.phase === "main" &&
        !(state as ManaWindowState).landsPlayedThisTurn
      ) {
        const lands = [...turn.manaPrograms].filter(([, program]) => program.sourceKind === "land");
        const handLands = lands.filter(([physicalId]) => state.hand.includes(physicalId));
        const targeted = new Set(
          input.events.flatMap((event) => event.slots.flatMap((slot) => slot.physicalIds)),
        );
        const noExchange = [...programs.values()].every((program) =>
          program.instructions.every((step) => step.operation === "draw"),
        );
        const noDrawActions = programs.size === 0 && !topSelection?.programs.size;
        const equivalentFutureLands =
          new Set(lands.map(([, program]) => hash(behavior(program)))).size <= 1;
        const relevant = noDrawActions ? handLands : lands;
        const legalReorder =
          !topSelection?.programs.size &&
          noExchange &&
          (noDrawActions || equivalentFutureLands) &&
          handLands.length > 0 &&
          relevant.every(
            ([physicalId, program]) =>
              !targeted.has(physicalId) &&
              !programs.has(physicalId) &&
              (() => {
                const face = facts
                  .get(cards.get(physicalId)!)!
                  .faces.find((face) => face.faceIndex === program.faceIndex)!;
                // The closed grammar cannot copy or rename permanents. A unique
                // legendary name therefore cannot introduce a legend-rule choice.
                return (
                  !face.supertypes.includes("Legendary") ||
                  [...turn.manaPrograms].filter(
                    ([otherId, other]) =>
                      other.sourceKind !== "ritual" &&
                      facts
                        .get(cards.get(otherId)!)!
                        .faces.find((candidate) => candidate.faceIndex === other.faceIndex)!
                        .name === face.name,
                  ).length === 1
                );
              })(),
          );
        if (legalReorder) {
          // In this closed action grammar, an unneeded free land can be played
          // before the remaining actions. No hand exchange can need its card,
          // and no later draw can offer a competing land use. Keep Stop for ties.
          const choices = new Map<string, (typeof actions)[number]>();
          for (const [physicalId, program] of handLands) {
            const resolution = turn.executor.execute(state as ManaWindowState, {
              kind: "deploy",
              physicalId,
              faceIndex: program.faceIndex,
            });
            if (resolution.unsupported)
              fail("Unsupported reordered land transition: " + resolution.reason);
            for (const next of resolution.transitions) {
              const target = decide(next, top);
              if (!choices.has(target))
                choices.set(
                  target,
                  action(
                    {
                      kind: "mana-resource",
                      sourceClass: classes.get(physicalId)!,
                      operation: "deploy",
                      mode: { behavior: behavior(program), permanent: null },
                      remainingMana: next.mana,
                      life: next.life,
                    },
                    target,
                  ),
                );
            }
          }
          if (choices.size)
            return { id, kind: "decision", actions: [...actions, ...choices.values()] };
        }
      }
      for (const source of input.sources) {
        const program = programs.get(source.physicalId)!;
        if (
          !state.hand.includes(source.physicalId) ||
          (state.phase === "response" && !program.canRespond)
        )
          continue;
        if (program.schemaVersion === "BoundSelectionAccessProgram@2") {
          const maximum = Math.min(
            state.library.length,
            Object.values(state.mana).reduce((n, v) => n + v, 0),
          );
          for (let chosenX = 0; chosenX <= maximum; chosenX++) {
            const modalChoice: ModalSelectionChoice = {
              chosenX,
              selectedOptionLines: [...program.modal.selectedOptionLines],
              beneficiary: "you",
              graveyardTargets: [],
            };
            for (const next of (
              selection!.executor as ReturnType<typeof createBoundSelectionAccessExecutorV2>
            ).beginUse(state, { ...source, buyback: false, modalChoice }).transitions) {
              spend();
              actions.push(
                action(
                  {
                    kind: "selection-cast",
                    ...source,
                    buyback: false,
                    modalChoice,
                    remainingMana: next.state.mana,
                    life: next.state.life,
                  },
                  resolve(next.state, top, source.physicalId, 0),
                ),
              );
              if (actions.length > input.budget.maximumEdges)
                fail("Modal selection casting action budget exceeded");
            }
          }
          continue;
        }
        if (program.schemaVersion === "BoundSelectionAccessProgram@1") {
          for (const buyback of program.buybackCost ? [false, true] : [false])
            for (const next of selection!.executor.beginUse(state as SelectionAccessState, {
              ...source,
              buyback,
            }).transitions) {
              spend();
              actions.push(
                action(
                  {
                    kind: "selection-cast",
                    ...source,
                    buyback,
                    remainingMana: next.state.mana,
                    life: next.state.life,
                  },
                  resolve(next.state, top, source.physicalId, 0),
                ),
              );
              if (actions.length > input.budget.maximumEdges)
                fail("Selection casting action budget exceeded");
            }
          continue;
        }
        const payments = payWindowCosts(
          {
            hand: {},
            battlefield: {},
            command: {},
            graveyard: {},
            tapped: {},
            mana: state.mana,
            life: state.life,
          },
          [program.printedManaCost],
        );
        for (const payment of payments) {
          const next = copy(state);
          next.hand = next.hand.filter((id) => id !== source.physicalId);
          next.mana = payment.mana;
          next.life = payment.life;
          actions.push(
            action(
              { kind: "cast", ...source, remainingMana: payment.mana, life: payment.life },
              resolve(next, top, source.physicalId, 0),
            ),
          );
          if (actions.length > (chanceDemand ? input.budget.maximumEdges : 128))
            fail("Access casting action budget exceeded");
        }
      }
      if (turn?.permissionSources)
        for (const [physicalId, program] of turn.permissionSources) {
          if (!state.hand.includes(physicalId) || (state.phase !== "main" && !program.instant))
            continue;
          for (const payment of payWindowCosts(
            {
              hand: {},
              battlefield: {},
              command: {},
              graveyard: {},
              tapped: {},
              mana: state.mana,
              life: state.life,
            },
            [program.printedManaCost],
          )) {
            actions.push(
              action(
                {
                  kind: "cast-permission-source",
                  physicalId,
                  definitionId: program.definitionId,
                  locator: program.locator,
                  remainingMana: payment.mana,
                  life: payment.life,
                },
                resolvePermission(state, top, physicalId, payment),
              ),
            );
            if (actions.length > (chanceDemand ? input.budget.maximumEdges : 128))
              fail("Shared permission casting action budget exceeded");
          }
        }
      if (turn?.tutorSources)
        for (const [physicalId, program] of turn.tutorSources) {
          if (
            !state.hand.includes(physicalId) ||
            (state.phase === "response" && !program.canRespond)
          )
            continue;
          const representatives = new Map<string, string>();
          for (const target of [...state.library].sort()) {
            spend();
            if (!program.candidateOracleIds.includes(cards.get(target)!)) continue;
            const key = hash({
              class: classes.get(target),
              observed: state.knownPhysicalIds.includes(target),
            });
            if (!representatives.has(key)) representatives.set(key, target);
          }
          const targets: Array<string | null> = [...representatives.values()];
          if (program.restricted || !targets.length) targets.push(null);
          for (const target of targets) {
            spend();
            const result = turn.tutorExecutor
              ? turn.tutorExecutor.execute(
                  state,
                  { physicalId, definitionId: program.definitionId },
                  target,
                )
              : (turn.tutorVersion === 2 ? executeBoundTutorUseV2 : executeBoundTutorUse)(
                  basic,
                  state,
                  { physicalId, definitionId: program.definitionId },
                  target,
                );
            if (result.unsupported) fail("Unsupported bound tutor resolution: " + result.reason);
            for (const transition of result.transitions) {
              spend();
              actions.push(
                action(
                  {
                    kind: "tutor-search",
                    physicalId,
                    definitionId: program.definitionId,
                    targetPhysicalId: target,
                    remainingMana: transition.state.mana,
                    life: transition.state.life,
                    knownTopCount: transition.knownTopCount,
                  },
                  decide(
                    selection ? resetSelectionLibraryKnowledge(transition.state) : transition.state,
                    transition.knownTopCount,
                  ),
                ),
              );
              if (actions.length > (lazyRanking ? input.budget.maximumEdges : 128))
                fail("Tutor search action budget exceeded; no partial source model");
            }
          }
        }
      if (additional)
        for (const [physicalId, program] of additional.programs) {
          if (
            !state.hand.includes(physicalId) ||
            (state.phase === "response" && !program.canRespond)
          )
            continue;
          const targets: Array<string | null> = state.library.length
            ? [...state.library].sort()
            : [null];
          for (const sacrificePhysicalId of [...state.battlefield].sort()) {
            const fodder = facts.get(cards.get(sacrificePhysicalId)!)!,
              permanent = (state as ManaWindowState).permanents[sacrificePhysicalId];
            if (
              !fodder.faces
                .find((face) => face.faceIndex === permanent.faceIndex)!
                .cardTypes.includes("Creature")
            )
              continue;
            const destinations: Array<"graveyard" | "command" | undefined> =
              fodder.zone === "command" ? ["graveyard", "command"] : [undefined];
            for (const sacrificeDestination of destinations)
              for (const targetPhysicalId of targets) {
                spend();
                const result = additionalExecutor!.execute(
                  state as ManaWindowState,
                  { physicalId, definitionId: program.definitionId },
                  {
                    sacrificePhysicalId,
                    targetPhysicalId,
                    ...(sacrificeDestination ? { sacrificeDestination } : {}),
                  },
                );
                if (result.unsupported)
                  fail("Unsupported additional tutor resolution: " + result.reason);
                for (const next of result.transitions) {
                  spend();
                  actions.push(
                    action(
                      {
                        kind: "additional-tutor-search",
                        physicalId,
                        definitionId: program.definitionId,
                        sacrificePhysicalId,
                        ...(sacrificeDestination ? { sacrificeDestination } : {}),
                        targetPhysicalId,
                        remainingMana: next.state.mana,
                        life: next.state.life,
                      },
                      decide(
                        selection ? resetSelectionLibraryKnowledge(next.state) : next.state,
                        next.knownTopCount,
                      ),
                    ),
                  );
                  if (actions.length > input.budget.maximumEdges)
                    fail("Additional tutor action budget exceeded; no partial source model");
                }
              }
          }
        }
      if (dynamics)
        for (const proposal of dynamics.propose(state as DynamicTutorState, spend)) {
          const rawNext = proposal.transition,
            next =
              selection && rawNext.shuffleEvents.length
                ? { ...rawNext, state: resetSelectionLibraryKnowledge(rawNext.state) }
                : rawNext;
          actions.push(
            action(
              {
                kind: "dynamic-tutor-use",
                sourceAction: proposal.action,
                remainingMana: next.state.mana,
                life: next.state.life,
                programHash: proposal.program.programHash,
              },
              decide(
                selection && next.knownTopCount !== null
                  ? resetSelectionLibraryKnowledge(next.state)
                  : next.state,
                next.knownTopCount ?? top,
              ),
            ),
          );
          if (actions.length > (chanceDemand ? input.budget.maximumEdges : 128))
            fail("Dynamic source action budget exceeded; no partial model");
        }
      if (turn?.permanentTutors)
        for (const [physicalId, program] of turn.permanentTutors.programs) {
          const operation =
            state.hand.includes(physicalId) || state.command.includes(physicalId)
              ? ("deploy" as const)
              : state.battlefield.includes(physicalId) && program.sourceMode === "activated"
                ? ("activate" as const)
                : null;
          if (!operation) continue;
          const discards: Array<string | undefined> = [];
          if (operation === "activate" && program.discardCost) {
            const seen = new Set<string>();
            for (const id of [...state.hand].sort()) {
              if (!program.discardCandidates.includes(cards.get(id)!)) continue;
              const key = classes.get(id)!;
              if (!seen.has(key)) {
                seen.add(key);
                discards.push(id);
              }
            }
          } else discards.push(undefined);
          for (const discardPhysicalId of discards) {
            spend();
            const prepared = turn.permanentTutors.executor.prepare(state as PermanentTutorState, {
              kind: operation,
              physicalId,
              definitionId: program.definitionId,
              ...(discardPhysicalId ? { discardPhysicalId } : {}),
            });
            if (prepared.unsupported)
              fail("Unsupported permanent tutor transition: " + prepared.reason);
            for (const row of prepared.rows) {
              const target = row.search
                ? intern(
                    {
                      stage: "permanent-tutor-search",
                      physicalId,
                      programHash: program.programHash,
                    },
                    row.state,
                    top,
                    (id) => {
                      const options: Array<{ physicalId: string | null; performSearch: boolean }> =
                          [],
                        groups = new Set<string>();
                      for (const member of [...row.state.library].sort()) {
                        spend();
                        if (!program.candidateOracleIds.includes(cards.get(member)!)) continue;
                        const key = classes.get(member)!;
                        if (!groups.has(key)) {
                          groups.add(key);
                          options.push({ physicalId: member, performSearch: true });
                        }
                      }
                      if (program.restricted || !options.length)
                        options.push({ physicalId: null, performSearch: true });
                      if (program.optionalSearch)
                        options.push({ physicalId: null, performSearch: false });
                      const choices: Array<{ actionId: string; target: string }> = [];
                      for (const option of options) {
                        const resolved = row.search!.resolve({
                          targetPhysicalId: option.physicalId,
                          performSearch: option.performSearch,
                        });
                        if (resolved.unsupported)
                          fail("Unsupported permanent tutor search: " + resolved.reason);
                        for (const next of resolved.transitions)
                          choices.push(
                            action(
                              {
                                kind: "permanent-tutor-search",
                                physicalId,
                                targetPhysicalId: option.physicalId,
                                performSearch: option.performSearch,
                              },
                              decide(
                                selection && next.knownTopCount !== null
                                  ? resetSelectionLibraryKnowledge(next.state)
                                  : next.state,
                                next.knownTopCount ?? top,
                              ),
                            ),
                          );
                      }
                      if (choices.length > (chanceDemand ? input.budget.maximumEdges : 128))
                        fail("Permanent tutor target choice budget exceeded; no partial model");
                      return { id, kind: "decision", actions: choices };
                    },
                  )
                : decide(row.state, top);
              actions.push(
                action(
                  {
                    kind: "permanent-tutor-pay",
                    physicalId,
                    definitionId: program.definitionId,
                    operation,
                    ...(discardPhysicalId ? { discardPhysicalId } : {}),
                    remainingMana: row.state.mana,
                    life: row.state.life,
                  },
                  target,
                ),
              );
              if (actions.length > (chanceDemand ? input.budget.maximumEdges : 128))
                fail("Permanent tutor payment action budget exceeded; no partial model");
            }
          }
        }
      if (turn?.permanentTutors?.startingFrames?.components)
        for (const [physicalId, program] of turn.permanentTutors.startingFrames.components
          .programs) {
          if (!state.hand.includes(physicalId) && !state.command.includes(physicalId)) continue;
          spend();
          const result = turn.permanentTutors.startingFrames.components.executor.execute(
            state as PermanentTutorState,
            { physicalId, faceIndex: program.faceIndex },
          );
          if (result.unsupported)
            fail("Unsupported component deployment transition: " + result.reason);
          for (const next of result.transitions) {
            actions.push(
              action(
                {
                  kind: "component-deploy",
                  physicalId,
                  faceIndex: program.faceIndex,
                  programHash: program.programHash,
                  remainingMana: next.mana,
                  life: next.life,
                },
                decide(next, top),
              ),
            );
            if (actions.length > (chanceDemand ? input.budget.maximumEdges : 128))
              fail("Component deployment action budget exceeded; no partial model");
          }
        }
      if (turn) {
        const demand = currentPhaseDemand(state);
        const seen = new Set<string>();
        for (const [source, program] of turn.manaPrograms) {
          const current = state as ManaWindowState;
          const permanent = current.permanents[source];
          const permit = state.exile.includes(source) ? activePermission(state, source) : null;
          const uses =
            state.hand.includes(source) || permit
              ? [
                  {
                    kind:
                      program.sourceKind === "ritual"
                        ? ("cast-ritual" as const)
                        : ("deploy" as const),
                    physicalId: source,
                    faceIndex: program.faceIndex,
                  },
                ]
              : permanent
                ? program.modes.map((mode) => ({
                    kind: "activate" as const,
                    physicalId: source,
                    modeId: mode.modeId,
                  }))
                : [];
          for (const use of uses) {
            const behavior =
              use.kind === "activate"
                ? manaBehavior(program).modes[
                    program.modes.findIndex((mode) => mode.modeId === use.modeId)
                  ]
                : manaBehavior(program);
            const resource = permanent ? permanentResource(state, source) : null;
            const key = hash({
              sourceClass: classes.get(source),
              use: use.kind,
              behavior,
              resource,
            });
            if (seen.has(key)) continue;
            seen.add(key);
            if (permit && program.sourceKind === "land" && !permit.grant.allowsLandPlay) continue;
            const ready = permit ? (copy(current) as ManaWindowState) : current;
            if (permit) {
              ready.exile = ready.exile.filter((id) => id !== source);
              ready.hand.push(source);
            }
            const resolution = permit
              ? turn.executor.executeWithCastingPermission(ready, use, {
                  withoutManaCost: permit.grant.castingPayment === "without-mana-cost",
                  spendAsAnyColor: permit.grant.manaSpendingPermission === "any-color",
                })
              : turn.executor.execute(current, use);
            if (resolution.unsupported)
              fail("Unsupported turn resource transition: " + resolution.reason);
            for (const next of resolution.transitions) {
              if (permit) {
                const carry = next as PermissionState,
                  window = carry.permissionWindows!.find(
                    (row) => row.grant.permissionGrantId === permit.grant.permissionGrantId,
                  )!;
                window.consumedPhysicalIds.push(source);
                carry.permissionUseCounts![permit.grant.sourcePhysicalId] =
                  (carry.permissionUseCounts![permit.grant.sourcePhysicalId] ?? 0) + 1;
              }
              if (
                use.kind === "activate" &&
                !program.modes.find((mode) => mode.modeId === use.modeId)!.sacrifice &&
                next.life === state.life &&
                Object.keys(phaseDemand).every((key) => {
                  const color = key as keyof typeof phaseDemand;
                  return (
                    Math.min(next.mana[color], demand[color]) ===
                    Math.min(state.mana[color], demand[color])
                  );
                })
              )
                continue;
              const resourceAction = action(
                {
                  kind: "mana-resource",
                  sourceClass: classes.get(source)!,
                  operation: use.kind,
                  mode: { behavior, permanent: resource },
                  remainingMana: next.mana,
                  life: next.life,
                },
                decide(next, top),
              );
              if (
                ((modal &&
                  [...selection!.programs].some(
                    ([id, p]) =>
                      p.schemaVersion === "BoundSelectionAccessProgram@2" &&
                      state.hand.includes(id),
                  )) ||
                  (topSelection &&
                    [...topSelection.programs.keys()].some((id) => state.hand.includes(id)) &&
                    (program.sourceKind === "land" || use.kind === "activate"))) &&
                next.life === state.life &&
                use.kind !== "cast-ritual"
              ) {
                const harmless =
                  use.kind === "activate"
                    ? program.modes.some(
                        (mode) =>
                          mode.modeId === use.modeId &&
                          !mode.sacrifice &&
                          mode.costStrings.every((cost) => /^(?:\{0\})*$/.test(cost)),
                      )
                    : !program.creature && !program.entersTapped;
                if (harmless) {
                  const before = modalResourceFrame(state),
                    after = modalResourceFrame(next);
                  if (after[0] > before[0] || (after[0] === before[0] && after[1] > before[1]))
                    modalPreparationRanks.set(JSON.stringify([id, resourceAction.actionId]), 1);
                }
              }
              actions.push(resourceAction);
              if (actions.length > (chanceDemand ? input.budget.maximumEdges : 128))
                fail("Turn resource action budget exceeded");
            }
          }
        }
        if ((state as ManaWindowState).turn < turn.byTurn) {
          const due = Math.max(0, state.hand.length - 7),
            keys = [...new Set(state.hand.map((id) => classes.get(id)!))].sort();
          const groups = new Map(
            keys.map((key) => [key, state.hand.filter((id) => classes.get(id) === key).sort()]),
          );
          function cleanup(pattern: string[], selected: string[]) {
            spend();
            if (pattern.length === due) {
              actions.push(
                action(
                  { kind: "next-turn", discardedClasses: pattern },
                  advanceTurn(state as ManaWindowState, top, selected),
                ),
              );
              if (actions.length > (chanceDemand ? input.budget.maximumEdges : 128))
                fail("Turn cleanup action budget exceeded");
              return;
            }
            for (const key of keys) {
              if (pattern.length && key < pattern[pattern.length - 1]) continue;
              const candidate = groups.get(key)![pattern.filter((item) => item === key).length];
              if (candidate) cleanup([...pattern, key], [...selected, candidate]);
            }
          }
          cleanup([], []);
        }
      }
      if (turn?.resourceEquivalence) {
        // Same observable successor has the same future opportunities. Retain
        // one real action witness rather than inventing a canonical mana color.
        const distinct = new Map<string, (typeof actions)[number]>();
        for (const candidate of actions) {
          const prior = distinct.get(candidate.target);
          if (!prior || candidate.actionId < prior.actionId)
            distinct.set(candidate.target, candidate);
        }
        return { id, kind: "decision", actions: [...distinct.values()] };
      }
      return { id, kind: "decision", actions };
    });
  }
  function advanceTurn(state: ManaWindowState, top: number, discard: string[]) {
    spend();
    const prepared = turn!.executor.prepareNextTurn(state, discard);
    if (prepared.unsupported) fail("Unsupported turn boundary: " + prepared.reason);
    if (!prepared.transitions.length) return terminal(state, top, true);
    const next = prepared.transitions[0];
    if (turn?.permissionSources)
      (next as PermissionState).permissionWindows = (
        next as PermissionState
      ).permissionWindows!.filter((window) => window.expiresTurn >= next.turn);
    return scheduled
      ? enterScheduledPhase(next, top, "upkeep", prepared.pendingNaturalDraws)
      : draw(next, top, prepared.pendingNaturalDraws, null, -2);
  }
  const root = draw(input.state, input.knownTopCount, input.naturalDraws, null, -1);
  const programHashes = [
    ...new Set(
      [
        ...programs.values(),
        ...(turn ? [...turn.manaPrograms.values()] : []),
        ...(turn?.permissionSources ? [...turn.permissionSources.values()] : []),
      ].map((program) => hash(program)),
    ),
  ].sort();
  if (turn?.permissionSources)
    programHashes.push(hash(RESOURCE_PERMISSION_PAYMENT_SEQUENCE_POLICY));
  if (turn?.support) programHashes.push(hash(turn.support.binding));
  if (turn?.permanentTutors?.startingFrames)
    programHashes.push(
      hash(COMBO_STARTING_FRAME_POLICY),
      ...[...turn.permanentTutors.startingFrames.executors.values()].map(
        (frame) => frame.programHash,
      ),
    );
  if (turn?.permanentTutors)
    programHashes.push(
      ...[...turn.permanentTutors.programs.values()].map((program) => hash(program)),
      hash(BOUND_PERMANENT_TUTOR_POLICY),
    );
  if (turn?.permanentTutors?.startingFrames?.components)
    programHashes.push(
      ...turn.permanentTutors.startingFrames.components.executor.programHashes,
      turn.permanentTutors.startingFrames.components.executor.bindingHash,
      hash(BOUND_COMPONENT_DEPLOYMENT_POLICY),
    );
  if (additional)
    programHashes.push(
      hash(BOUND_ADDITIONAL_TUTOR_POLICY),
      hash(BOUND_TUTOR_STATE_V3_POLICY),
      ...[...additional.programs.values()].map((p) => p.programHash),
    );
  if (dynamics)
    programHashes.push(
      hash(BOUND_DYNAMIC_TUTOR_EXECUTION_POLICY),
      hash(DYNAMIC_TUTOR_PROPOSAL_POLICY),
      ...[...dynamics.programs.values()].map((p) => p.programHash),
      ...[...dynamics.entries.values()].map((p) => p.programHash),
      hash(dynamics.unsupportedEntries),
    );
  if (turn?.tutorSources)
    programHashes.push(
      ...[...new Set([...turn.tutorSources.values()].map((program) => hash(program)))],
      hash(
        turn.tutorVersion === 3
          ? BOUND_TUTOR_STATE_V3_POLICY
          : turn.tutorVersion === 2
            ? BOUND_TUTOR_STATE_V2_POLICY
            : BOUND_TUTOR_STATE_POLICY,
      ),
    );
  if (turn && !programHashes.length)
    programHashes.push(
      hash({ schemaVersion: "BoundNaturalTurnProgram@1", rules: turn.executor.rules }),
    );
  if (turn?.resourceEquivalence)
    programHashes.push(
      hash({
        ...RESOURCE_EQUIVALENCE_POLICY,
        distinguishingColors: [...distinguishingColors].sort(),
        impossibleEvents: [...impossibleEvents].sort(),
      }),
    );
  if (equipment)
    programHashes.push(
      hash(SOURCE_EQUIPMENT_PROTECTION_OBSERVED_POLICY),
      ...equipment.executor.programs.map((p) => p.programHash),
    );
  if (topSelection)
    programHashes.push(
      hash(SOURCE_TOP_SELECTION_OBSERVED_POLICY),
      hash([...topSelection.programs]),
      ...topSelection.executor.programs.map((p) => p.programHash),
    );
  if (attachment)
    programHashes.push(
      hash(BOUND_ATTACHMENT_DRAW_POLICY),
      ...[...attachment.programs.values()].map((p) => p.programHash),
    );
  if (scheduled)
    programHashes.push(
      hash(BOUND_SCHEDULED_DRAW_POLICY),
      ...[...scheduled.programs.values()].map((p) => p.programHash),
    );
  if (selection)
    programHashes.push(hash(modal ? BOUND_MODAL_SELECTION_POLICY : BOUND_SELECTION_ACCESS_POLICY));
  if (lazyRanking)
    programHashes.push(
      hash(
        selection
          ? selectionPolicy
          : additional
            ? SOURCE_ADDITIONAL_TUTOR_OBSERVED_POLICY
            : chanceDemand
              ? SOURCE_DEMANDED_DYNAMIC_TUTOR_OBSERVED_POLICY
              : SOURCE_RANKED_DYNAMIC_TUTOR_OBSERVED_POLICY,
      ),
    );
  if (selection) programHashes.splice(0, programHashes.length, ...new Set(programHashes));
  const compilerInputHash = hash({
    cardFacts: [...basic.cardFacts].sort((a, b) => a.oracleId.localeCompare(b.oracleId)),
    input,
    programHashes,
    ...(dynamics
      ? {
          dynamicTutorModel: equipment
            ? "SourceBoundTurnAccessModel@23"
            : attachment
              ? "SourceBoundTurnAccessModel@22"
              : scheduled
                ? "SourceBoundTurnAccessModel@21"
                : modal
                  ? "SourceBoundTurnAccessModel@20"
                  : selection
                    ? "SourceBoundTurnAccessModel@19"
                    : additional
                      ? "SourceBoundTurnAccessModel@18"
                      : chanceDemand
                        ? "SourceBoundTurnAccessModel@17"
                        : lazyRanking
                          ? "SourceBoundTurnAccessModel@16"
                          : "SourceBoundTurnAccessModel@15",
          ...(lazyRanking
            ? {
                policyEvaluation: selection
                  ? selectionPolicy
                  : additional
                    ? SOURCE_ADDITIONAL_TUTOR_OBSERVED_POLICY
                    : chanceDemand
                      ? SOURCE_DEMANDED_DYNAMIC_TUTOR_OBSERVED_POLICY
                      : SOURCE_RANKED_DYNAMIC_TUTOR_OBSERVED_POLICY,
              }
            : {}),
          dynamicTutorPolicy: BOUND_DYNAMIC_TUTOR_EXECUTION_POLICY,
          dynamicProposalPolicy: DYNAMIC_TUTOR_PROPOSAL_POLICY,
        }
      : {}),
    ...(deferred
      ? {
          kernelVersion: turn?.permanentTutors?.startingFrames
            ? turn.permanentTutors.startingFrames.components
              ? turn.permanentTutors.startingFrames.components.withSupport
                ? "SourceBoundTurnAccessComponentKernel@2"
                : "SourceBoundTurnAccessComponentKernel@1"
              : turn.permanentTutors.startingFrames.physicalSupport
                ? "SourceBoundTurnAccessPhysicalSupportKernel@1"
                : turn.permanentTutors.startingFrames.physicalRecovery
                  ? "SourceBoundTurnAccessPhysicalRecoveryKernel@1"
                  : turn.permanentTutors.startingFrames.startupProgress
                    ? "SourceBoundTurnAccessStartingFrameKernel@2"
                    : "SourceBoundTurnAccessStartingFrameKernel@1"
            : turn?.permanentTutors
              ? "SourceBoundTurnAccessPermanentTutorKernel@1"
              : turn?.tutorSources
                ? turn.tutorVersion === 2
                  ? "SourceBoundTurnAccessTutorKernel@2"
                  : "SourceBoundTurnAccessTutorKernel@1"
                : turn?.permissionSources
                  ? "SourceBoundTurnAccessPermissionKernel@1"
                  : "SourceBoundTurnAccessKernel@1",
          physicalManaSources: "distinct",
        }
      : {}),
    ...(turn?.support ? { support: turn.support.binding } : {}),
    ...(turn?.permanentTutors?.startingFrames?.physicalRecovery
      ? {
          physicalRecoveryPolicy: additional
            ? PHYSICAL_COMPONENT_ADDITIONAL_RECOVERY_POLICY
            : PHYSICAL_RECOVERY_POLICY,
        }
      : {}),
    ...(turn?.permanentTutors?.startingFrames?.physicalSupport
      ? {
          physicalSupportPolicy: equipment
            ? PHYSICAL_COMPONENT_EQUIPMENT_SUPPORT_POLICY
            : additional
              ? PHYSICAL_COMPONENT_ADDITIONAL_SUPPORT_POLICY
              : PHYSICAL_SUPPORT_POLICY,
          remainingFramePolicy: COMBO_REMAINING_FRAME_POLICY,
        }
      : {}),
    ...(turn?.permanentTutors?.startingFrames
      ? {
          startingFramePolicy: COMBO_STARTING_FRAME_POLICY,
          startingFrameBindings: turn.permanentTutors.startingFrames.bindings,
          ...(turn.permanentTutors.startingFrames.startupProgress
            ? {
                startupProgressPolicy: SOURCE_STARTING_FRAME_V2_OBSERVED_POLICY,
                startingFrameClassPolicy: turn.permanentTutors.startingFrames.classPolicy,
              }
            : {}),
        }
      : {}),
    ...(turn?.permanentTutors
      ? {
          permanentTutorPolicy:
            turn.permanentTutors.policyVersion === 2
              ? BOUND_PERMANENT_TUTOR_V2_POLICY
              : BOUND_PERMANENT_TUTOR_POLICY,
          permanentTutorSources: [...turn.permanentTutors.programs].map(
            ([physicalId, program]) => ({ physicalId, programHash: hash(program) }),
          ),
        }
      : {}),
    ...(turn?.tutorSources
      ? {
          tutorPolicy:
            turn.tutorVersion === 3
              ? BOUND_TUTOR_STATE_V3_POLICY
              : turn.tutorVersion === 2
                ? BOUND_TUTOR_STATE_V2_POLICY
                : BOUND_TUTOR_STATE_POLICY,
          tutorSources: [...turn.tutorSources].map(([physicalId, program]) => ({
            physicalId,
            programHash: hash(program),
          })),
        }
      : {}),
    ...(turn?.permissionSources
      ? {
          permissionSources: [...turn.permissionSources].map(([physicalId, program]) => ({
            physicalId,
            programHash: hash(program),
          })),
          permissionPolicy: RESOURCE_PERMISSION_PAYMENT_SEQUENCE_POLICY,
          transitionPolicy: SOURCE_PERMISSION_TRANSITION_POLICY,
        }
      : {}),
    ...(turn
      ? {
          turnWindow: {
            byTurn: turn.byTurn,
            drawRule: turn.drawRule,
            eventCosts: [...turn.eventCosts].sort(([a], [b]) => a.localeCompare(b)),
            manaSources: [...turn.manaPrograms].map(([physicalId, program]) => ({
              physicalId,
              programHash: hash(program),
            })),
            rules: turn.executor.rules,
            ...(turn.resourceEquivalence
              ? { resourceEquivalence: "ResourceEquivalencePolicy@1" }
              : {}),
          },
        }
      : {}),
  });
  const graph = {
    schemaVersion: "FiniteObservedDecision@2" as const,
    origin: "source-bound-compiler" as const,
    semantics: "observed-state-chance-dag" as const,
    compilerVersion: turn
      ? turn.resourceEquivalence
        ? "SourceBoundTurnAccessCompiler@2"
        : "SourceBoundTurnAccessCompiler@1"
      : "SourceBoundAccessCompiler@1",
    compilerInputHash,
    programHashes,
    root,
    routeIds: input.events.map((event) => event.eventId),
    objectiveRouteIds: input.objectiveEventIds,
    nodes: [...nodes.values()].sort((a, b) => a.id.localeCompare(b.id)),
    budget: {
      maximumStates: input.budget.maximumStates,
      maximumEdges: input.budget.maximumEdges,
      maximumArithmeticOperations: input.budget.maximumArithmeticOperations,
      maximumIntegerBits: input.budget.maximumIntegerBits,
    },
  };
  return {
    input,
    graph,
    programs,
    observations,
    actionDetails,
    compilerOperations: operations,
    getNode,
    policyAction,
    getCompilerStatistics: () => ({
      allocatedStates: memo.size + (chanceDemand ? chanceSuccessors.size : 0),
      completedStates: nodes.size,
      completedEdges: edgeCount,
      compilerOperations: operations,
      resourceClosureCache: { ...resourceClosureCache },
      ...(chanceDemand
        ? { chanceSuccessorsDeclared: chanceSuccessors.size, chanceSuccessorsRealized }
        : {}),
    }),
    resourceClosureCache: { ...resourceClosureCache },
    cardClasses: new Set(classes.values()).size,
  };
}
