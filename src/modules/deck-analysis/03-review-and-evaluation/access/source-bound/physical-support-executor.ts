import {
  compileBoundTargetedCounterProtection,
  executeBoundTargetedCounterProtection,
} from "../targeted-counter-protection";
import {
  createBoundEquipmentProtectionExecutor,
  type EquipmentProtectionState,
} from "../equipment-protection";
import {
  compileBoundAttachmentDrawProgram,
  BOUND_ATTACHMENT_DRAW_POLICY,
} from "../attachment-draw-access";
import {
  compileBoundScheduledDrawProgram,
  BOUND_SCHEDULED_DRAW_POLICY,
} from "../scheduled-draw-access";
import { BOUND_ADDITIONAL_TUTOR_POLICY } from "../additional-cost-tutor";
import {
  executeBoundSupportUseV3,
  type PlanWindowState,
  payWindowCosts,
} from "../../kernel/plan-window-state";
import {
  getDynamicTutorCharacteristics,
  compileBoundDynamicTutorEntryProgram,
  BOUND_DYNAMIC_TUTOR_EXECUTION_POLICY,
  type DynamicTutorState,
} from "../dynamic-tutor";
import {
  compileBoundComponentProgram,
  BOUND_COMPONENT_DEPLOYMENT_POLICY,
  compileBoundPermanentTutorProgram,
  compileBoundPermanentTutorProgramV2,
  validatePhysicalAccessState,
  type PermanentTutorState,
  matchesAccessHandChoice,
} from "../access-window";
import { resolveAndVerifyPinnedRules } from "@/modules/data-foundation/semantics/compact-rules-reference";
import { createComboStartingFrameExecutor } from "../combo-readiness";
import { z } from "zod";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { createBoundManaExecutor, type ManaWindowState } from "../mana-window";
import {
  id,
  count,
  type Basic,
  supportDeclarationSchema,
  sourceBoundSupportInputSchema,
  PHYSICAL_SUPPORT_POLICY,
  PHYSICAL_COMPONENT_SUPPORT_POLICY,
  BOUND_COMPONENT_EXECUTION_POLICY,
  type PhysicalSupportOptions,
  PHYSICAL_COMPONENT_ADDITIONAL_SUPPORT_POLICY,
  PHYSICAL_COMPONENT_EQUIPMENT_SUPPORT_POLICY,
} from "./contracts-and-policies";
import { declaredDynamicBody } from "./physical-recovery-executor";

export function createBoundComponentExecutor(
  rawBasic: Basic,
  options: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic" | "sourcePolicy"> & {
    componentSources: Array<{ oracleId: string; faceIndex: number }>;
  },
) {
  const basic = structuredClone(rawBasic),
    refs = structuredClone(options.componentSources),
    programs = new Map<
      string,
      Extract<ReturnType<typeof compileBoundComponentProgram>, { supported: true }>["program"]
    >();
  for (const ref of refs) {
    const key = JSON.stringify([ref.oracleId, ref.faceIndex]);
    if (programs.has(key)) throw new Error("Duplicate component program identity");
    const compiled = compileBoundComponentProgram(basic, ref);
    if (!compiled.supported) throw new Error("Unsupported component lifecycle: " + compiled.reason);
    programs.set(key, compiled.program);
  }
  const mana = createBoundManaExecutor({
      ...options,
      basic,
      componentSources: refs,
      sourcePolicy: "BoundManaSourcePolicy@3",
    }),
    resolved = resolveAndVerifyPinnedRules(options.reference, options.reader),
    bindingHash = hash({
      policy: BOUND_COMPONENT_DEPLOYMENT_POLICY,
      programs: [...programs.values()].map((program) => program.programHash).sort(),
      facts: basic.cardFacts,
      profiles: basic.intrinsicCapabilities.cards,
      rules: resolved.reference,
      ...(options.dynamicTutorPolicy
        ? { dynamicTutorPolicy: BOUND_DYNAMIC_TUTOR_EXECUTION_POLICY }
        : {}),
    });
  return {
    bindingHash,
    programHashes: [...programs.values()].map((program) => program.programHash).sort(),
    execute(initial: PermanentTutorState, rawAction: { physicalId: string; faceIndex: number }) {
      mana.validateState(initial);
      const action = z.strictObject({ physicalId: id, faceIndex: count }).parse(rawAction),
        cards = new Map(initial.cards.map((card) => [card.physicalId, card.oracleId])),
        oracleId = cards.get(action.physicalId);
      if (!oracleId) throw new Error("Unknown physical component identity");
      const program = programs.get(JSON.stringify([oracleId, action.faceIndex]));
      if (!program) throw new Error("Unbound component deployment program");
      const body = {
          schemaVersion: "BoundComponentDeployment@1" as const,
          visibility: "internal" as const,
          policyVersion: BOUND_COMPONENT_DEPLOYMENT_POLICY.version,
          scope: BOUND_COMPONENT_DEPLOYMENT_POLICY.scope,
          bindingHash,
          programHash: program.programHash,
          inputHash: hash({ bindingHash, initial, action }),
          evidenceIds: [...program.evidenceIds],
        },
        finish = (
          transitions: PermanentTutorState[],
          unsupported = false,
          reason: string | null = null,
        ) => ({
          ...body,
          transitions,
          unsupported,
          reason,
          assumptions: [
            "Only the printed deployment resolves; declared activated abilities are not used and unknown automatic effects are not skipped.",
            "This validates a supplied reached state, not its arrival probability or later route execution.",
          ],
        });
      for (const physicalId of initial.command)
        if (
          basic.cardFacts.find((fact) => fact.oracleId === cards.get(physicalId))!.zone !==
          "command"
        )
          throw new Error("Invalid command-zone component identity");
      if (
        !initial.turn ||
        initial.phase !== "main" ||
        (!initial.hand.includes(action.physicalId) && !initial.command.includes(action.physicalId))
      )
        return finish([]);
      const fact = basic.cardFacts.find((fact) => fact.oracleId === oracleId)!,
        casts = initial.commanderCasts?.[action.physicalId];
      if (fact.zone === "command" && (!Number.isSafeInteger(casts) || casts! < 0))
        return finish(
          [],
          true,
          "Commander component needs explicit prior command-zone cast history",
        );
      const fromCommand = initial.command.includes(action.physicalId),
        tax = fromCommand ? 2 * casts! : 0;
      if (!Number.isSafeInteger(tax) || (fromCommand && !Number.isSafeInteger(casts! + 1)))
        throw new Error("Component commander cast count exceeds exact integer support");
      if (
        program.legendary &&
        initial.battlefield.some(
          (physicalId) =>
            basic.cardFacts
              .find((fact) => fact.oracleId === cards.get(physicalId))!
              .faces.find((face) => face.faceIndex === initial.permanents[physicalId].faceIndex)!
              .name === program.name,
        )
      )
        return finish([], true, "Component entry requires an explicit legend-rule choice");
      // Reuse the existing mana lifecycle check before spending anything, without
      // advancing the turn. Unknown present effects cannot be erased by casting.
      for (const physicalId of initial.battlefield) {
        const ref = {
            oracleId: cards.get(physicalId)!,
            faceIndex: initial.permanents[physicalId].faceIndex,
          },
          compiled = mana.compile(ref);
        if (
          !compiled.supported &&
          !programs.has(JSON.stringify([ref.oracleId, ref.faceIndex])) &&
          !options.permanentTutorSources?.some((source) => source.oracleId === ref.oracleId)
        )
          return finish([], true, "Unmodeled battlefield component obligation");
      }
      const transitions = payWindowCosts(
        {
          hand: {},
          battlefield: {},
          graveyard: {},
          command: {},
          tapped: {},
          mana: initial.mana,
          life: initial.life,
        },
        [program.deploymentCost, ...(fromCommand ? ["{" + tax + "}"] : [])],
      ).map((paid) => {
        const next = structuredClone(initial);
        next.mana = paid.mana;
        next.life = paid.life;
        next.hand = next.hand.filter((id) => id !== action.physicalId);
        next.command = next.command.filter((id) => id !== action.physicalId);
        next.battlefield.push(action.physicalId);
        next.permanents[action.physicalId] = {
          faceIndex: program.faceIndex,
          enteredTurn: next.turn,
          controllerSinceTurn: next.turn,
          tapped: program.entersTapped,
        };
        if (fromCommand) next.commanderCasts![action.physicalId]++;
        mana.validateState(next);
        return next;
      });
      return finish(transitions);
    },
  };
}

export function createBoundComponentExecutorV2(
  rawBasic: Basic,
  options: Parameters<typeof createBoundComponentExecutor>[1],
) {
  const basic = structuredClone(rawBasic),
    componentSources = structuredClone(options.componentSources),
    companions = structuredClone(options.permanentTutorSources ?? []),
    base = createBoundComponentExecutor(basic, {
      ...options,
      componentSources,
      permanentTutorSources: companions,
    }),
    companionPrograms = companions.map((ref) => {
      const compiled = (
        options.permanentTutorPolicy
          ? compileBoundPermanentTutorProgramV2
          : compileBoundPermanentTutorProgram
      )(basic, ref);
      if (!compiled.supported)
        throw new Error("Unsupported component companion: " + compiled.reason);
      return compiled.program;
    }),
    bindingHash = hash({
      policy: BOUND_COMPONENT_EXECUTION_POLICY,
      baseBindingHash: base.bindingHash,
      companionProgramHashes: [
        ...new Set(companionPrograms.map((program) => program.programHash)),
      ].sort(),
    }),
    companionOracles = new Set(companionPrograms.map((program) => program.oracleId)),
    faces = new Set(
      [...componentSources, ...companionPrograms].map((ref) => ref.oracleId + ":" + ref.faceIndex),
    );
  return {
    bindingHash,
    programHashes: [
      ...new Set([
        ...base.programHashes,
        ...companionPrograms.map((program) => program.programHash),
        hash(BOUND_COMPONENT_EXECUTION_POLICY),
      ]),
    ].sort(),
    execute(initial: PermanentTutorState, action: Parameters<typeof base.execute>[1]) {
      const result = base.execute(initial, action),
        wrongFace = initial.battlefield.some((id) => {
          const oracleId = initial.cards.find((card) => card.physicalId === id)!.oracleId;
          return (
            companionOracles.has(oracleId) &&
            !faces.has(oracleId + ":" + initial.permanents[id].faceIndex)
          );
        });
      return {
        ...result,
        schemaVersion: "BoundComponentDeployment@2" as const,
        policyVersion: BOUND_COMPONENT_EXECUTION_POLICY.version,
        bindingHash,
        inputHash: hash({ bindingHash, initial, action }),
        ...(wrongFace
          ? {
              transitions: [],
              unsupported: true,
              reason: "Component companion has an unbound current face",
            }
          : {}),
      };
    },
  };
}

export function createBoundPhysicalSupportExecutor(
  rawBasic: Basic,
  options: PhysicalSupportOptions,
) {
  return createPhysicalSupportExecutor(rawBasic, options, false);
}

export function createBoundComponentPhysicalSupportExecutor(
  rawBasic: Basic,
  options: PhysicalSupportOptions,
) {
  return createPhysicalSupportExecutor(rawBasic, options, true);
}

export function createPhysicalSupportExecutor(
  rawBasic: Basic,
  options: PhysicalSupportOptions,
  componentBodies: boolean,
) {
  if (
    options.additionalTutorPolicy !== undefined &&
    (!componentBodies || options.additionalTutorPolicy !== BOUND_ADDITIONAL_TUTOR_POLICY.version)
  )
    throw Error("Unknown extended response lifecycle");
  const selectedPolicy = options.equipmentProtectionPolicy
    ? PHYSICAL_COMPONENT_EQUIPMENT_SUPPORT_POLICY
    : options.additionalTutorPolicy
      ? PHYSICAL_COMPONENT_ADDITIONAL_SUPPORT_POLICY
      : componentBodies
        ? PHYSICAL_COMPONENT_SUPPORT_POLICY
        : PHYSICAL_SUPPORT_POLICY;
  const basic = structuredClone(rawBasic),
    declaration = supportDeclarationSchema.parse(options.declaration),
    event = sourceBoundSupportInputSchema.shape.events.element.parse(options.event);
  if (declaration.scenario.kind === "recover")
    throw new Error("Physical response executor requires counter or protection");
  if (event.eventId !== declaration.eventId)
    throw new Error("Physical response event binding mismatch");
  const scenario = declaration.scenario,
    population = structuredClone(options.population),
    byPhysical = new Map(population.map((card) => [card.physicalId, card.oracleId]));
  if (
    byPhysical.size !== population.length ||
    event.slots.some(
      (slot) =>
        slot.physicalIds.some((id) => !byPhysical.has(id)) ||
        slot.physicalIds.includes(declaration.sourcePhysicalId),
    )
  )
    throw new Error("Physical response has invalid or overlapping component identities");
  const sourceId = byPhysical.get(declaration.sourcePhysicalId),
    fact = basic.cardFacts.find((fact) => fact.oracleId === sourceId),
    profile = basic.intrinsicCapabilities.cards.find((card) => card.oracleId === sourceId),
    binding = profile?.abilities.find(
      (binding) => binding.definitionId === declaration.definitionId,
    );
  if (!fact || !profile || !binding) throw new Error("Unbound physical response source");
  const ability = profile.profile.abilities[Number(binding.pointer.split("/")[2])],
    face = fact.faces.find((face) => face.faceIndex === ability.origin.faceIndex);
  if (!face || !["spell", "activated"].includes(ability.kind) || fact.faces.length !== 1)
    throw new Error("Physical response source requires one spell or activated face");
  if (
    profile.profile.abilities.some(
      (other) =>
        other !== ability &&
        !(
          other.kind === "static" &&
          "instructions" in other &&
          other.instructions.every(
            (instruction) =>
              "operation" in instruction &&
              ["keyword", "alternative-cost"].includes(instruction.operation),
          )
        ),
    )
  )
    throw new Error("Physical response source has additional unresolved obligations");
  const operation: Parameters<typeof executeBoundSupportUseV3>[3] =
    scenario.kind === "counter"
      ? {
          kind: "counter",
          threat: basic.cardFacts.find((fact) => fact.oracleId === scenario.threatOracleId)!,
        }
      : {
          kind: "protect",
          targetOracleId: byPhysical.get(scenario.targetPhysicalId)!,
          threatRemoval: scenario.threatRemoval,
          threatIsTargeted: scenario.threatIsTargeted,
        };
  if (
    (operation.kind === "counter" && !operation.threat) ||
    (operation.kind === "protect" &&
      (!operation.targetOracleId ||
        scenario.kind !== "protect" ||
        !event.slots.some(
          (slot) =>
            slot.zone === "battlefield" && slot.physicalIds.includes(scenario.targetPhysicalId),
        )))
  )
    throw new Error("Physical response has an unbound threat or target");
  const ref = {
      oracleId: fact.oracleId,
      definitionId: declaration.definitionId,
      ...(declaration.alternativeDefinitionId
        ? { alternativeDefinitionId: declaration.alternativeDefinitionId }
        : {}),
    },
    resolved = resolveAndVerifyPinnedRules(options.reference, options.reader);
  for (const rule of selectedPolicy.rules)
    if (!resolved.allowedRuleSet.has(rule))
      throw new Error("Physical response rule basis is incomplete: " + rule);
  const mana = createBoundManaExecutor({
    ...options,
    basic,
    sourcePolicy: "BoundManaSourcePolicy@3",
  });
  const equipment = options.equipmentProtectionPolicy
    ? createBoundEquipmentProtectionExecutor(basic, options.equipmentProtectionSources ?? [], {
        ...options,
        sourceRuntime: "SourceEquipmentProtectionRuntime@1",
        companionSources: options.equipmentCompanionSources,
      })
    : null;
  const closedBodies = new Map<string, boolean>();
  function closedBody(oracleId: string, faceIndex: number) {
    const key = oracleId + ":" + faceIndex,
      cached = closedBodies.get(key);
    if (cached !== undefined) return cached;
    let closed = oracleId === sourceId && faceIndex === face!.faceIndex;
    if (!closed) {
      const compiled = mana.compile({ oracleId, faceIndex });
      closed = compiled.supported && compiled.program.sourceKind !== "ritual";
      if (!closed)
        closed = (
          basic.intrinsicCapabilities.cards.find((card) => card.oracleId === oracleId)?.abilities ??
          []
        ).some((binding) => {
          const result = (
            options.permanentTutorPolicy
              ? compileBoundPermanentTutorProgramV2
              : compileBoundPermanentTutorProgram
          )(basic, { oracleId, definitionId: binding.definitionId });
          return result.supported && result.program.faceIndex === faceIndex;
        });
    }
    if (!closed && equipment)
      closed = equipment.programs.some(
        (p) => p.source.oracleId === oracleId && p.source.faceIndex === faceIndex,
      );
    if (!closed && componentBodies)
      closed = compileBoundComponentProgram(basic, { oracleId, faceIndex }).supported;
    if (!closed && options.dynamicTutorPolicy && options.dynamicEntryOracleIds?.includes(oracleId))
      closed = compileBoundDynamicTutorEntryProgram(basic, oracleId).supported;
    if (!closed) closed = declaredDynamicBody(basic, options, oracleId, faceIndex);
    if (!closed && options.attachmentDrawPolicy) {
      const attachment = options.attachmentDrawSources?.find((r) => r.oracleId === oracleId),
        scheduled = options.scheduledDrawSources?.find((r) => r.oracleId === oracleId);
      closed = Boolean(
        (attachment && compileBoundAttachmentDrawProgram(basic, attachment).supported) ||
        (scheduled && compileBoundScheduledDrawProgram(basic, scheduled).supported),
      );
    }
    closedBodies.set(key, closed);
    return closed;
  }
  function counts(state: ManaWindowState): PlanWindowState {
    const result: PlanWindowState = {
      hand: {},
      battlefield: {},
      graveyard: {},
      exile: {},
      command: {},
      tapped: {},
      readyToTap: {},
      mana: { ...state.mana },
      life: state.life,
    };
    for (const zone of ["hand", "battlefield", "graveyard", "exile", "command"] as const)
      for (const id of state[zone]) {
        const oracle = byPhysical.get(id)!;
        result[zone]![oracle] = (result[zone]![oracle] ?? 0) + 1;
      }
    for (const id of state.battlefield) {
      const oracle = byPhysical.get(id)!,
        permanent = state.permanents[id],
        fact = basic.cardFacts.find((fact) => fact.oracleId === oracle)!,
        face = fact.faces.find((face) => face.faceIndex === permanent.faceIndex)!;
      if (permanent.tapped) result.tapped[oracle] = (result.tapped[oracle] ?? 0) + 1;
      else if (
        !face.cardTypes.includes("Creature") ||
        fact.keywords.includes("Haste") ||
        Boolean(
          options.dynamicTutorPolicy &&
          getDynamicTutorCharacteristics(basic, state as DynamicTutorState, id).haste,
        ) ||
        Boolean(
          equipment?.programs.length &&
          equipment.keywordsFor(state as EquipmentProtectionState, id).includes("haste"),
        ) ||
        permanent.controllerSinceTurn < state.turn
      )
        result.readyToTap![oracle] = (result.readyToTap![oracle] ?? 0) + 1;
    }
    return result;
  }
  const probe: PlanWindowState = {
    hand: {},
    battlefield: {},
    graveyard: {},
    exile: {},
    command: {},
    tapped: {},
    readyToTap: {},
    mana: { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 },
    life: 40,
  };
  probe[ability.kind === "activated" ? "battlefield" : "hand"][fact.oracleId] = 1;
  if (componentBodies && ability.kind === "activated") probe.readyToTap![fact.oracleId] = 1;
  const counterProtection =
      options.equipmentProtectionPolicy && operation.kind === "protect"
        ? compileBoundTargetedCounterProtection(basic, ref)
        : null,
    eager = executeBoundSupportUseV3(basic, probe, ref, operation);
  if (eager.unsupported && !counterProtection)
    throw new Error("Unsupported physical response grammar: " + eager.reason);
  const alternateBinding = profile.abilities.find(
      (binding) => binding.definitionId === declaration.alternativeDefinitionId,
    ),
    alternate = alternateBinding
      ? profile.profile.abilities[Number(alternateBinding.pointer.split("/")[2])]
      : undefined,
    handQueries =
      alternate && "queries" in alternate
        ? alternate.queries.filter(
            (query) =>
              query.kind === "objects" &&
              query.location.kind === "zone" &&
              query.location.zone === "hand",
          )
        : [];
  const paymentClasses = new Map(
    population.map((card) => [
      card.physicalId,
      hash({
        commander:
          basic.cardFacts.find((fact) => fact.oracleId === card.oracleId)!.zone === "command",
        eligible: handQueries.map((query) => {
          if (query.kind !== "objects") throw new Error("Invalid response hand selector");
          const matched = matchesAccessHandChoice(
            query.objects,
            basic.cardFacts.find((fact) => fact.oracleId === card.oracleId)!,
            {
              sourceOracleId: fact.oracleId,
              sourcePhysicalId: declaration.sourcePhysicalId,
              targetPhysicalId: card.physicalId,
            },
          );
          if (matched === null)
            throw new Error("Physical response hand selector needs additional state");
          return matched;
        }),
      }),
    ]),
  );
  const populationHash = hash(
      [...population].sort((a, b) => a.physicalId.localeCompare(b.physicalId)),
    ),
    bindingHash = hash({
      ...(equipment ? { equipmentProtectionBindingHash: equipment.bindingHash } : {}),
      ...(options.attachmentDrawPolicy
        ? {
            attachmentDrawPolicy: BOUND_ATTACHMENT_DRAW_POLICY,
            attachmentSources: options.attachmentDrawSources,
            scheduledDrawPolicy: BOUND_SCHEDULED_DRAW_POLICY,
            scheduledSources: options.scheduledDrawSources,
          }
        : {}),
      policy: selectedPolicy,
      declaration,
      event,
      population,
      facts: basic.cardFacts,
      profiles: basic.intrinsicCapabilities.cards,
      rules: resolved.reference,
      ...(options.dynamicTutorPolicy
        ? { dynamicTutorPolicy: BOUND_DYNAMIC_TUTOR_EXECUTION_POLICY }
        : {}),
    });
  const project = (state: PlanWindowState) =>
    ["hand", "battlefield", "graveyard", "exile", "command"].map((zone) =>
      basic.cardFacts.map((fact) => state[zone as "hand"]?.[fact.oracleId] ?? 0),
    );
  function slotsRemain(state: ManaWindowState) {
    const owned = new Map<string, number>();
    function augment(index: number, seen: Set<string>): boolean {
      const slot = event.slots[index];
      for (const id of state[slot.zone]) {
        if (!slot.physicalIds.includes(id) || seen.has(id)) continue;
        seen.add(id);
        const previous = owned.get(id);
        if (previous === undefined || augment(previous, seen)) {
          owned.set(id, index);
          return true;
        }
      }
      return false;
    }
    return event.slots.every((_, index) => augment(index, new Set()));
  }
  return {
    bindingHash,
    paymentClassFor(physicalId: string) {
      const value = paymentClasses.get(physicalId);
      if (!value) throw new Error("Unknown physical response payment-class identity");
      return value;
    },
    execute(initial: ManaWindowState, frame?: ReturnType<typeof createComboStartingFrameExecutor>) {
      mana.validateState(initial);
      if (
        hash([...initial.cards].sort((a, b) => a.physicalId.localeCompare(b.physicalId))) !==
        populationHash
      )
        throw new Error("Physical response population binding mismatch");
      const resolutions: Array<{ state: ManaWindowState; evidenceIds: string[] }> = [],
        transitions: Array<{ state: ManaWindowState; evidenceIds: string[] }> = [],
        body = {
          schemaVersion: options.equipmentProtectionPolicy
            ? ("BoundPhysicalSupportWindow@4" as const)
            : options.additionalTutorPolicy
              ? ("BoundPhysicalSupportWindow@3" as const)
              : componentBodies
                ? ("BoundPhysicalSupportWindow@2" as const)
                : ("BoundPhysicalSupportWindow@1" as const),
          visibility: "internal" as const,
          scope: selectedPolicy.scope,
          policyVersion: selectedPolicy.version,
          bindingHash,
          inputHash: hash({ bindingHash, initial, frameHash: frame?.programHash ?? null }),
        },
        finish = (status: "ready" | "not-ready" | "unsupported", reasonCodes: string[]) => ({
          ...body,
          status,
          reasonCodes,
          resolutions,
          transitions: status === "unsupported" ? [] : transitions,
        });
      if (
        initial.battlefield.some(
          (id) => !closedBody(byPhysical.get(id)!, initial.permanents[id].faceIndex),
        )
      )
        return finish("unsupported", ["unmodeled-battlefield-response-obligation"]);
      if (ability.kind === "spell" && !initial.hand.includes(declaration.sourcePhysicalId))
        return finish("not-ready", ["physical-response-source-not-in-hand"]);
      if (ability.kind === "activated") {
        const permanent = initial.permanents[declaration.sourcePhysicalId];
        if (!permanent || permanent.faceIndex !== face.faceIndex)
          return finish("not-ready", ["physical-response-source-not-on-battlefield"]);
        if (
          "costs" in ability &&
          ability.costs.some((cost) => cost.kind === "tap-source") &&
          (permanent.tapped ||
            (face.cardTypes.includes("Creature") &&
              !fact.keywords.includes("Haste") &&
              !(
                options.dynamicTutorPolicy &&
                getDynamicTutorCharacteristics(
                  basic,
                  initial as DynamicTutorState,
                  declaration.sourcePhysicalId,
                ).haste
              ) &&
              !Boolean(
                equipment?.programs.length &&
                equipment
                  .keywordsFor(initial as EquipmentProtectionState, declaration.sourcePhysicalId)
                  .includes("haste"),
              ) &&
              permanent.controllerSinceTurn >= initial.turn))
        )
          return finish("not-ready", ["physical-response-source-not-ready"]);
      }
      if (scenario.kind === "protect" && !initial.battlefield.includes(scenario.targetPhysicalId))
        return finish("not-ready", ["physical-protection-target-not-on-battlefield"]);
      if (!slotsRemain(initial)) return finish("not-ready", ["initial-physical-component-not-met"]);
      if (
        equipment?.programs.length &&
        scenario.kind === "protect" &&
        "queries" in ability &&
        ability.queries.some(
          (q) =>
            q.kind === "objects" &&
            q.selection === "target" &&
            q.location.kind === "zone" &&
            q.location.zone === "battlefield",
        ) &&
        equipment.inspectProtection(initial as EquipmentProtectionState, {
          targetPhysicalId: scenario.targetPhysicalId,
          threatIsTargeted: true,
          threatController: "you",
        }).protected
      )
        return finish("not-ready", ["controller-target-blocked-by-shroud"]);
      if (frame && frame.startupPaymentHash !== hash(event.manaCosts))
        throw new Error("Physical response startup payment binding mismatch");
      const beforeFrame = frame?.execute(initial);
      if (beforeFrame?.status === "unsupported")
        return finish("unsupported", beforeFrame.reasonCodes);
      if (beforeFrame && beforeFrame.status !== "ready")
        return finish("not-ready", ["initial-source-frame-not-met"]);
      for (const paid of beforeFrame
        ? beforeFrame.transitions.map((row) => row.state)
        : payWindowCosts(counts(initial), event.manaCosts)) {
        const before = { ...structuredClone(initial), mana: paid.mana, life: paid.life };
        if (counterProtection && scenario.kind === "protect") {
          for (const row of executeBoundTargetedCounterProtection(
            basic,
            counterProtection,
            before,
            declaration.sourcePhysicalId,
            scenario.targetPhysicalId,
          )) {
            resolutions.push(row);
            if (!slotsRemain(row.state)) continue;
            if (frame) {
              const remaining = frame.inspect(row.state);
              if (remaining.status === "unsupported")
                return finish("unsupported", remaining.reasonCodes);
              if (remaining.status !== "ready") continue;
            }
            transitions.push(row);
          }
          continue;
        }
        const result = executeBoundSupportUseV3(basic, counts(before), ref, operation);
        if (result.unsupported)
          return finish("unsupported", [
            result.reason ?? "unsupported-physical-response-operation",
          ]);
        for (const row of result.transitions) {
          const consumed = structuredClone(before);
          consumed.mana = row.state.mana;
          consumed.life = row.state.life;
          if (ability.kind === "spell") {
            consumed.hand = consumed.hand.filter((id) => id !== declaration.sourcePhysicalId);
            consumed.graveyard.push(declaration.sourcePhysicalId);
          } else if ("costs" in ability && ability.costs.some((cost) => cost.kind === "tap-source"))
            consumed.permanents[declaration.sourcePhysicalId].tapped = true;
          const expected = counts(consumed),
            pitches = basic.cardFacts.flatMap((fact) =>
              Array.from(
                {
                  length: Math.max(
                    0,
                    (expected.hand[fact.oracleId] ?? 0) - (row.state.hand[fact.oracleId] ?? 0),
                  ),
                },
                () => fact.oracleId,
              ),
            );
          if (pitches.length > 1)
            return finish("unsupported", ["multiple-physical-response-cost-objects-not-modeled"]);
          const choices = pitches.length
            ? consumed.hand.filter((id) => byPhysical.get(id) === pitches[0])
            : [null];
          for (const pitch of choices) {
            const next = structuredClone(consumed);
            if (pitch !== null) {
              next.hand = next.hand.filter((id) => id !== pitch);
              next.exile.push(pitch);
            }
            if (hash(project(counts(next))) !== hash(project(row.state)))
              return finish("unsupported", ["response-operation-has-unmapped-physical-costs"]);
            validatePhysicalAccessState(basic, next);
            resolutions.push({ state: structuredClone(next), evidenceIds: [...row.evidenceIds] });
            if (resolutions.length > selectedPolicy.maximumStates)
              throw new Error("Physical response state budget exceeded; no partial result");
            if (!slotsRemain(next)) continue;
            if (frame) {
              const remaining = frame.inspect(next);
              if (remaining.status === "unsupported")
                return finish("unsupported", remaining.reasonCodes);
              if (remaining.status !== "ready") continue;
            }
            transitions.push({ state: next, evidenceIds: [...row.evidenceIds] });
          }
        }
      }
      return finish(
        transitions.length ? "ready" : "not-ready",
        transitions.length ? [] : ["physical-response-or-remaining-frame-not-met"],
      );
    },
  };
}
