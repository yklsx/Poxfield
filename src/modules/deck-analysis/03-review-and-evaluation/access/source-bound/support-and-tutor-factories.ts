import { compileBoundTargetedCounterProtection } from "../targeted-counter-protection";
import { type EquipmentProtectionState } from "../equipment-protection";
import { BOUND_ADDITIONAL_TUTOR_POLICY } from "../additional-cost-tutor";
import {
  compileBoundTutorProgramV3,
  createBoundTutorExecutorV3,
  compileBoundPermanentTutorProgram,
  compileBoundPermanentTutorProgramV2,
  createBoundPermanentTutorExecutor,
  createBoundPermanentTutorExecutorV2,
  createBoundTutorExecutorV2,
  compileBoundTutorProgramV2,
  compileBoundTutorProgram,
  type AccessWindowState,
} from "../access-window";
import {
  executeBoundSupportUseV3,
  executeBoundSupportUse,
  compileWindowPaymentProgress,
  type PlanWindowState,
  payWindowCosts,
} from "../../kernel/plan-window-state";
import { getDynamicTutorCharacteristics, type DynamicTutorState } from "../dynamic-tutor";
import { createComboStartingFrameExecutor, type ComboReadinessInput } from "../combo-readiness";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { createBoundManaExecutor, type ManaWindowState } from "../mana-window";
import {
  id,
  count,
  zones,
  type Basic,
  type TutorProgram,
  type PermanentTutorProgram,
  type ComponentContext,
  type StartingFrameContext,
  type PermanentTutorContext,
  fail,
  unique,
  SOURCE_SUPPORT_OBSERVED_POLICY,
  SHARED_SUPPORT_TRANSITION_POLICY,
  sourceBoundSupportInputSchema,
  type BoundTurnSupport,
  sourceBoundTutorTurnInputSchema,
  sourceBoundTutorV2TurnInputSchema,
  sourceBoundPermanentTutorInputSchema,
  sourceBoundStartingFrameInputSchema,
  sourceBoundStartingFrameV2InputSchema,
  PHYSICAL_RECOVERY_POLICY,
  PHYSICAL_COMPONENT_RECOVERY_POLICY,
  sourceBoundPhysicalRecoveryInputSchema,
  PHYSICAL_SUPPORT_POLICY,
  PHYSICAL_COMPONENT_SUPPORT_POLICY,
  sourceBoundPhysicalSupportInputSchema,
  PHYSICAL_COMPONENT_ADDITIONAL_SUPPORT_POLICY,
  PHYSICAL_COMPONENT_ADDITIONAL_RECOVERY_POLICY,
  PHYSICAL_COMPONENT_EQUIPMENT_SUPPORT_POLICY,
} from "./contracts-and-policies";
import {
  createBoundPhysicalRecoveryExecutor,
  createBoundComponentPhysicalRecoveryExecutor,
} from "./physical-recovery-executor";
import {
  createBoundPhysicalSupportExecutor,
  createBoundComponentPhysicalSupportExecutor,
} from "./physical-support-executor";
import { createPermissionKernelFactory } from "./turn-and-sampling-factories";

export function createSourceBoundTurnAccessSupportKernelFactory(
  basic: Basic,
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
  onCompilerSpend?: () => void,
) {
  return prepareSupportKernelFactory(basic, raw, rules, onCompilerSpend);
}

export function prepareSupportKernelFactory(
  basic: Basic,
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
  onCompilerSpend?: () => void,
  tutorSources?: Map<string, TutorProgram>,
  tutorVersion?: 2 | 3,
  tutorExecutor?: ReturnType<typeof createBoundTutorExecutorV2>,
  permanentTutors?: PermanentTutorContext,
) {
  basic = structuredClone(basic);
  const { supportScenarios, ...selected } = sourceBoundSupportInputSchema.parse(raw);
  unique(
    supportScenarios.map((row) => row.eventId),
    "support event identities",
  );
  const byPhysical = new Map(selected.state.cards.map((card) => [card.physicalId, card.oracleId]));
  const physicalRecoveryBindings: Array<{ eventId: string; bindingHash: string }> = [];
  const physicalSupportBindings: Array<{ eventId: string; bindingHash: string }> = [];
  const physicalSupportPaymentClasses = permanentTutors?.startingFrames?.physicalSupport
    ? new Map(selected.state.cards.map((card) => [card.physicalId, [] as string[]]))
    : undefined;
  const support: BoundTurnSupport = {
    binding: {
      policy: SOURCE_SUPPORT_OBSERVED_POLICY,
      transitions: SHARED_SUPPORT_TRANSITION_POLICY,
      supportScenarios,
      profiles: basic.intrinsicCapabilities.cards,
      ...(permanentTutors?.startingFrames?.physicalRecovery
        ? {
            physicalRecoveryPolicy: permanentTutors.startingFrames.components?.dynamic
              ?.additionalTutors
              ? PHYSICAL_COMPONENT_ADDITIONAL_RECOVERY_POLICY
              : permanentTutors.startingFrames.components?.withSupport
                ? PHYSICAL_COMPONENT_RECOVERY_POLICY
                : PHYSICAL_RECOVERY_POLICY,
            physicalRecoveryBindings,
          }
        : {}),
      ...(permanentTutors?.startingFrames?.physicalSupport
        ? {
            physicalSupportPolicy: permanentTutors.startingFrames.components?.dynamic
              ?.equipmentProtection
              ? PHYSICAL_COMPONENT_EQUIPMENT_SUPPORT_POLICY
              : permanentTutors.startingFrames.components?.dynamic?.additionalTutors
                ? PHYSICAL_COMPONENT_ADDITIONAL_SUPPORT_POLICY
                : permanentTutors.startingFrames.components?.withSupport
                  ? PHYSICAL_COMPONENT_SUPPORT_POLICY
                  : PHYSICAL_SUPPORT_POLICY,
            physicalSupportBindings,
          }
        : {}),
    },
    ...(physicalSupportPaymentClasses ? { paymentClasses: physicalSupportPaymentClasses } : {}),
    costs: [],
    distinguished: new Set(),
    checks: new Map(),
    progress: new Map(),
  };
  const asPlanState = (state: AccessWindowState): PlanWindowState => {
    const zones = Object.fromEntries(
      ["hand", "battlefield", "graveyard", "exile", "command"].map((zone) => {
        const counts: Record<string, number> = {};
        for (const physicalId of state[zone as "hand"]) {
          const oracleId = byPhysical.get(physicalId)!;
          counts[oracleId] = (counts[oracleId] ?? 0) + 1;
        }
        return [zone, counts];
      }),
    );
    const tapped: Record<string, number> = {},
      readyToTap: Record<string, number> = {},
      current = state as ManaWindowState;
    for (const physicalId of state.battlefield) {
      const oracleId = byPhysical.get(physicalId)!,
        permanent = current.permanents[physicalId];
      if (!permanent) fail("Support battlefield object lacks physical readiness state");
      if (permanent.tapped) tapped[oracleId] = (tapped[oracleId] ?? 0) + 1;
      else if (
        permanent.controllerSinceTurn < current.turn ||
        basic.cardFacts.find((card) => card.oracleId === oracleId)!.keywords.includes("Haste") ||
        Boolean(
          rules.dynamicTutorPolicy &&
          getDynamicTutorCharacteristics(basic, current as DynamicTutorState, physicalId).haste,
        )
      )
        readyToTap[oracleId] = (readyToTap[oracleId] ?? 0) + 1;
    }
    return {
      hand: {},
      battlefield: {},
      graveyard: {},
      command: {},
      ...zones,
      tapped,
      readyToTap,
      mana: { ...state.mana },
      life: state.life,
    };
  };
  for (const declaration of supportScenarios) {
    const equipment = permanentTutors?.startingFrames?.components?.dynamic?.equipmentProtection,
      p = equipment?.programs.get(declaration.sourcePhysicalId);
    if (p) {
      const event = selected.events.find((e) => e.eventId === declaration.eventId);
      if (
        !event ||
        p.source.definitionId !== declaration.definitionId ||
        declaration.alternativeDefinitionId ||
        declaration.scenario.kind !== "protect"
      )
        fail("Equipment support requires its exact static protection and target");
      const target = declaration.scenario.targetPhysicalId;
      if (
        !event.slots.some(
          (slot) => slot.zone === "battlefield" && slot.physicalIds.includes(target),
        )
      )
        fail("Equipment support target must bind a battlefield component");
      support.distinguished.add(target);
      support.distinguished.add(declaration.sourcePhysicalId);
      support.costs.push(p.deploymentCost, ...p.equipCosts);
      support.progress.set(
        declaration.eventId,
        (state) =>
          Number(state.battlefield.includes(declaration.sourcePhysicalId)) +
          Number(
            (state as EquipmentProtectionState).protectionAttachments?.[
              declaration.sourcePhysicalId
            ] === target,
          ),
      );
      support.checks.set(declaration.eventId, (state, startup) => {
        if (
          !state.battlefield.includes(declaration.sourcePhysicalId) ||
          (state as EquipmentProtectionState).protectionAttachments?.[
            declaration.sourcePhysicalId
          ] !== target
        )
          return false;
        const frame = permanentTutors!.startingFrames!.executors.get(declaration.eventId);
        if (frame) {
          const r = frame.execute(state as ManaWindowState);
          if (r.status === "unsupported")
            fail("Unsupported equipment starting frame: " + r.reasonCodes.join(","));
          if (r.status !== "ready") return false;
        }
        return (
          equipment!.executor.checkStartupProtection(state as EquipmentProtectionState, {
            slots: event.slots,
            manaCosts: startup,
            threat: {
              targetPhysicalId: target,
              threatIsTargeted:
                declaration.scenario.kind === "protect" && declaration.scenario.threatIsTargeted,
              threatController: "opponent",
            },
          }).status === "ready"
        );
      });
      continue;
    }
    const demandStart = support.costs.length;
    const event = selected.events.find((event) => event.eventId === declaration.eventId);
    if (!event) fail("Unknown support event identity");
    const oracleId = byPhysical.get(declaration.sourcePhysicalId),
      fact = basic.cardFacts.find((card) => card.oracleId === oracleId),
      profile = basic.intrinsicCapabilities.cards.find((card) => card.oracleId === oracleId),
      binding = profile?.abilities.find(
        (binding) => binding.definitionId === declaration.definitionId,
      );
    if (!fact || !profile || !binding) fail("Unbound support source ability");
    if (event.slots.some((slot) => slot.physicalIds.includes(declaration.sourcePhysicalId)))
      fail(
        "Support source overlaps a required physical component; an explicit execution model is required",
      );
    const ability = profile.profile.abilities[Number(binding.pointer.split("/")[2])],
      face = fact.faces.find((face) => face.faceIndex === ability.origin.faceIndex)!;
    const expectedOperation =
      declaration.scenario.kind === "counter"
        ? "counter"
        : declaration.scenario.kind === "protect"
          ? "grant-keyword"
          : "move-zone";
    if (
      !("instructions" in ability) ||
      !ability.instructions.some(
        (instruction) => "operation" in instruction && instruction.operation === expectedOperation,
      )
    )
      fail("Declared support operation is absent from its bound source ability");
    if (declaration.scenario.kind === "counter" || declaration.scenario.kind === "recover") {
      const zone = declaration.scenario.kind === "counter" ? "stack" : "graveyard";
      if (
        !("queries" in ability) ||
        !ability.instructions.some(
          (instruction) =>
            "operation" in instruction &&
            instruction.operation === expectedOperation &&
            "queryKeys" in instruction &&
            ability.queries.some(
              (query) =>
                instruction.queryKeys.includes(query.queryKey) &&
                query.kind === "objects" &&
                query.location.kind === "zone" &&
                query.location.zone === zone,
            ),
        )
      )
        fail("Declared support operation lacks its required source region");
    }
    const ref = {
      oracleId: fact.oracleId,
      definitionId: declaration.definitionId,
      ...(declaration.alternativeDefinitionId
        ? { alternativeDefinitionId: declaration.alternativeDefinitionId }
        : {}),
    };
    let scenario: Parameters<typeof executeBoundSupportUse>[3];
    if (declaration.scenario.kind === "counter") {
      const threatOracleId = declaration.scenario.threatOracleId;
      const threat = basic.cardFacts.find((card) => card.oracleId === threatOracleId);
      if (!threat) fail("Unknown declared counter threat Oracle");
      scenario = { kind: "counter", threat };
    } else {
      const targetId = declaration.scenario.targetPhysicalId,
        targetOracleId = byPhysical.get(targetId);
      if (
        !targetOracleId ||
        !event.slots.some(
          (slot) => slot.zone === "battlefield" && slot.physicalIds.includes(targetId),
        )
      )
        fail("Support target must be an explicit battlefield component of this event");
      if (targetOracleId === fact.oracleId)
        fail(
          "Support source and target share an Oracle; this conditional model requires distinct source and target identities",
        );
      support.distinguished.add(targetId);
      if (declaration.scenario.kind === "recover" && declaration.scenario.recastToBattlefield) {
        const target = basic.cardFacts.find((card) => card.oracleId === targetOracleId)!;
        if (target.faces.length !== 1 || !target.faces[0].manaCost)
          fail("Recovery recast demand requires a bound single-face cost");
        support.costs.push(target.faces[0].manaCost);
      }
      scenario =
        declaration.scenario.kind === "protect"
          ? {
              kind: "protect",
              targetOracleId,
              threatRemoval: declaration.scenario.threatRemoval,
              threatIsTargeted: declaration.scenario.threatIsTargeted,
            }
          : {
              kind: "recover",
              targetOracleId,
              recastToBattlefield: declaration.scenario.recastToBattlefield,
            };
    }
    // Identity/evidence validation is eager even if this card is never drawn.
    const eagerCheck = (
      permanentTutors?.startingFrames?.physicalRecovery && scenario.kind === "recover"
        ? executeBoundSupportUseV3
        : executeBoundSupportUse
    )(
      basic,
      asPlanState({ ...selected.state, battlefield: [] } as AccessWindowState),
      ref,
      scenario,
    );
    if (
      eagerCheck.unsupported &&
      !(
        equipment &&
        scenario.kind === "protect" &&
        compileBoundTargetedCounterProtection(basic, ref)
      )
    )
      fail("Unsupported shared support source grammar: " + eagerCheck.reason);
    if (ability.kind === "activated" && "costs" in ability) {
      for (const cost of ability.costs)
        if (cost.kind === "mana")
          support.costs.push(
            "{" +
              cost.generic +
              "}" +
              Object.entries(cost.pips)
                .map(([color, count]) => ("{" + color + "}").repeat(count))
                .join(""),
          );
    } else if (
      permanentTutors?.startingFrames?.physicalSupport &&
      declaration.alternativeDefinitionId
    )
      support.costs.push("{0}");
    else if (face.manaCost) support.costs.push(face.manaCost);
    else fail("Support source has no bound mana demand");
    if (declaration.scenario.kind === "recover") support.costs.push(...event.manaCosts);
    support.distinguished.add(declaration.sourcePhysicalId);
    const progress = compileWindowPaymentProgress([
      ...event.manaCosts,
      ...support.costs.slice(demandStart),
    ]);
    support.progress.set(event.eventId, (state) =>
      state.hand.includes(declaration.sourcePhysicalId) ||
      state.battlefield.includes(declaration.sourcePhysicalId)
        ? progress(state)
        : 0,
    );
    support.checks.set(event.eventId, (state, startupCosts) => {
      if (
        !state.hand.includes(declaration.sourcePhysicalId) &&
        !state.battlefield.includes(declaration.sourcePhysicalId)
      )
        return false;
      const before = asPlanState(state);
      if (declaration.scenario.kind !== "counter") {
        if (!state.battlefield.includes(declaration.scenario.targetPhysicalId)) return false;
        if (declaration.scenario.kind === "recover") {
          const target = byPhysical.get(declaration.scenario.targetPhysicalId)!;
          before.battlefield[target]--;
          before[declaration.scenario.threatRemoval === "destroy" ? "graveyard" : "exile"]![
            target
          ] =
            (before[declaration.scenario.threatRemoval === "destroy" ? "graveyard" : "exile"]![
              target
            ] ?? 0) + 1;
          // Preserve readiness of other physical copies of the same Oracle.
          const removed = (state as ManaWindowState).permanents[
            declaration.scenario.targetPhysicalId
          ];
          if (removed.tapped) before.tapped[target]--;
          else if ((before.readyToTap?.[target] ?? 0) > 0) before.readyToTap![target]--;
        }
      }
      for (const paid of payWindowCosts(before, startupCosts)) {
        const result = executeBoundSupportUse(basic, paid, ref, scenario);
        if (result.unsupported) fail("Unsupported shared support operation: " + result.reason);
        for (const transition of result.transitions) {
          if (declaration.scenario.kind !== "recover") return true;
          const target = byPhysical.get(declaration.scenario.targetPhysicalId)!;
          if (
            (transition.state.battlefield[target] ?? 0) <
            (asPlanState(state).battlefield[target] ?? 0)
          )
            continue;
          if (payWindowCosts(transition.state, startupCosts).length) return true;
        }
      }
      return false;
    });
    if (
      permanentTutors?.startingFrames?.physicalRecovery &&
      declaration.scenario.kind === "recover"
    ) {
      const physical = (
        permanentTutors.startingFrames.components?.withSupport
          ? createBoundComponentPhysicalRecoveryExecutor
          : createBoundPhysicalRecoveryExecutor
      )(basic, {
        ...rules,
        ...(permanentTutors?.startingFrames?.components?.dynamic?.additionalTutors
          ? {
              additionalTutorPolicy:
                BOUND_ADDITIONAL_TUTOR_POLICY.version as "BoundAdditionalTutorPolicy@1",
            }
          : {}),
        declaration,
        population: selected.state.cards,
      });
      physicalRecoveryBindings.push({
        eventId: declaration.eventId,
        bindingHash: physical.bindingHash,
      });
      support.checks.set(declaration.eventId, (state, startupCosts) => {
        const receipt = physical.execute(
          state as ManaWindowState,
          startupCosts,
          permanentTutors.startingFrames!.executors.get(declaration.eventId),
        );
        if (receipt.status === "unsupported")
          fail("Unsupported physical recovery window: " + receipt.reasonCodes.join(","));
        return receipt.status === "ready";
      });
    }
    if (
      permanentTutors?.startingFrames?.physicalSupport &&
      declaration.scenario.kind !== "recover"
    ) {
      const physical = (
        permanentTutors.startingFrames.components?.withSupport
          ? createBoundComponentPhysicalSupportExecutor
          : createBoundPhysicalSupportExecutor
      )(basic, {
        ...rules,
        ...(permanentTutors?.startingFrames?.components?.dynamic?.additionalTutors
          ? {
              additionalTutorPolicy:
                BOUND_ADDITIONAL_TUTOR_POLICY.version as "BoundAdditionalTutorPolicy@1",
            }
          : {}),
        declaration,
        event,
        population: selected.state.cards,
      });
      physicalSupportBindings.push({
        eventId: declaration.eventId,
        bindingHash: physical.bindingHash,
      });
      for (const card of selected.state.cards)
        physicalSupportPaymentClasses!
          .get(card.physicalId)!
          .push(physical.paymentClassFor(card.physicalId));
      support.checks.set(declaration.eventId, (state) => {
        const receipt = physical.execute(
          state as ManaWindowState,
          permanentTutors.startingFrames!.executors.get(declaration.eventId),
        );
        if (receipt.status === "unsupported")
          fail("Unsupported physical response window: " + receipt.reasonCodes.join(","));
        return receipt.status === "ready";
      });
    }
  }
  return createPermissionKernelFactory(
    basic,
    { ...selected, schemaVersion: "SourceBoundTurnAccessModel@3" },
    rules,
    onCompilerSpend,
    support,
    tutorSources,
    tutorVersion,
    tutorExecutor,
    permanentTutors,
  );
}

export function createSourceBoundTurnAccessTutorKernelFactory(
  basic: Basic,
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
  onCompilerSpend?: () => void,
) {
  return createTutorKernelFactory(basic, raw, rules, onCompilerSpend, false);
}

export function createSourceBoundTurnAccessTutorV2KernelFactory(
  basic: Basic,
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
  onCompilerSpend?: () => void,
) {
  return createTutorKernelFactory(basic, raw, rules, onCompilerSpend, true);
}

export function createTutorKernelFactory(
  basic: Basic,
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
  onCompilerSpend: (() => void) | undefined,
  extended: boolean,
  permanentTutors?: PermanentTutorContext,
) {
  basic = structuredClone(basic);
  const {
    tutorSources: selected,
    supportScenarios,
    ...parsed
  } = (extended ? sourceBoundTutorV2TurnInputSchema : sourceBoundTutorTurnInputSchema).parse(raw);
  unique(
    selected.map((source) => source.physicalId),
    "tutor source physical identities",
  );
  const sourceQualifier = Boolean(
    permanentTutors?.startingFrames?.components?.dynamic?.additionalTutors,
  );
  const tutorSources = new Map<string, TutorProgram>();
  for (const source of [...selected].sort((a, b) => a.physicalId.localeCompare(b.physicalId))) {
    const physical = parsed.state.cards.find((card) => card.physicalId === source.physicalId);
    if (!physical) fail("Unknown tutor source physical identity");
    const compiled = (
      sourceQualifier
        ? compileBoundTutorProgramV3
        : extended
          ? compileBoundTutorProgramV2
          : compileBoundTutorProgram
    )(basic, { oracleId: physical.oracleId, definitionId: source.definitionId });
    if (!compiled.supported) fail("Unsupported tutor source program: " + compiled.reason);
    tutorSources.set(source.physicalId, compiled.program);
  }
  const tutorExecutor = extended
    ? (sourceQualifier ? createBoundTutorExecutorV3 : createBoundTutorExecutorV2)(
        basic,
        [...tutorSources.values()].map((program) => ({
          oracleId: program.oracleId,
          definitionId: program.definitionId,
        })),
      )
    : undefined;
  return supportScenarios
    ? prepareSupportKernelFactory(
        basic,
        { ...parsed, schemaVersion: "SourceBoundTurnAccessModel@4", supportScenarios },
        rules,
        onCompilerSpend,
        tutorSources,
        sourceQualifier ? 3 : extended ? 2 : undefined,
        tutorExecutor,
        permanentTutors,
      )
    : createPermissionKernelFactory(
        basic,
        { ...parsed, schemaVersion: "SourceBoundTurnAccessModel@3" },
        rules,
        onCompilerSpend,
        undefined,
        tutorSources,
        sourceQualifier ? 3 : extended ? 2 : undefined,
        tutorExecutor,
        permanentTutors,
      );
}

export function createSourceBoundTurnAccessPermanentTutorKernelFactory(
  basic: Basic,
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
  onCompilerSpend?: () => void,
) {
  return createPermanentTutorKernelFactory(basic, raw, rules, onCompilerSpend);
}

export function createPermanentTutorKernelFactory(
  basic: Basic,
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
  onCompilerSpend?: () => void,
  startingFrames?: StartingFrameContext,
) {
  basic = structuredClone(basic);
  const { permanentTutorSources, ...parsed } = sourceBoundPermanentTutorInputSchema.parse(raw),
    programs = new Map<string, PermanentTutorProgram>();
  unique(
    permanentTutorSources.map((source) => source.physicalId),
    "permanent tutor source identities",
  );
  const expectedCommand = parsed.state.cards
    .filter(
      (card) => basic.cardFacts.find((fact) => fact.oracleId === card.oracleId)?.zone === "command",
    )
    .map((card) => card.physicalId)
    .sort();
  if (JSON.stringify([...parsed.state.command].sort()) !== JSON.stringify(expectedCommand))
    fail("Fresh command zone does not match commander identity");
  for (const source of permanentTutorSources) {
    const physical = parsed.state.cards.find((card) => card.physicalId === source.physicalId);
    if (!physical) fail("Unknown permanent tutor physical source");
    const compiled = (
      rules.permanentTutorPolicy
        ? compileBoundPermanentTutorProgramV2
        : compileBoundPermanentTutorProgram
    )(basic, { oracleId: physical.oracleId, definitionId: source.definitionId });
    if (!compiled.supported) fail("Unsupported permanent tutor source: " + compiled.reason);
    if (
      parsed.tutorSources.some((ref) => ref.physicalId === source.physicalId) ||
      parsed.manaSources.some((ref) => ref.physicalId === source.physicalId)
    )
      fail("Permanent tutor source has overlapping lifecycle declarations");
    programs.set(source.physicalId, compiled.program);
  }
  const refs = [...programs.values()].map((program) => ({
      oracleId: program.oracleId,
      definitionId: program.definitionId,
    })),
    context = {
      ...(rules.permanentTutorPolicy ? { policyVersion: 2 as const } : {}),
      programs,
      refs,
      executor: (rules.permanentTutorPolicy
        ? createBoundPermanentTutorExecutorV2
        : createBoundPermanentTutorExecutor)(basic, refs),
      ...(startingFrames ? { startingFrames } : {}),
    };
  return createTutorKernelFactory(
    basic,
    { ...parsed, schemaVersion: "SourceBoundTurnAccessModel@6" },
    rules,
    onCompilerSpend,
    true,
    context,
  );
}

export function createSourceBoundTurnAccessStartingFrameKernelFactory(
  basic: Basic & { snapshot: { contentHash: string } },
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
  onCompilerSpend?: () => void,
) {
  return createStartingFrameKernelFactory(basic, raw, rules, onCompilerSpend);
}

export function createStartingFrameKernelFactory(
  basic: Basic & { snapshot: { contentHash: string } },
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
  onCompilerSpend?: () => void,
  startupProgress = false,
  physicalRecovery = false,
  physicalSupport = false,
  components?: ComponentContext,
) {
  basic = structuredClone(basic);
  const { startingFrames, ...selected } = (
      physicalSupport
        ? sourceBoundPhysicalSupportInputSchema
        : physicalRecovery
          ? sourceBoundPhysicalRecoveryInputSchema
          : startupProgress
            ? sourceBoundStartingFrameV2InputSchema
            : sourceBoundStartingFrameInputSchema
    ).parse(raw),
    {
      chanceEquivalence: _equivalence,
      recoveryModel: _recovery,
      sharedSupportModel: _shared,
      ...parsed
    } = selected as typeof selected & {
      chanceEquivalence?: "source-predicate-classes@1" | "oracle-classes@1";
      recoveryModel?: string;
      sharedSupportModel?: string;
    },
    executors: StartingFrameContext["executors"] = new Map(),
    bindings: StartingFrameContext["bindings"] = [];
  unique(
    startingFrames.map((frame) => frame.eventId),
    "bound starting frame event identities",
  );
  for (const frame of startingFrames) {
    const input = structuredClone(frame.input) as ComboReadinessInput;
    if (
      !input?.basic ||
      hash(input.basic.cardFacts) !== hash(basic.cardFacts) ||
      input.basic.snapshot?.contentHash !== basic.snapshot.contentHash
    )
      fail("Starting frame source facts or snapshot identity mismatch");
    if (
      !physicalRecovery &&
      parsed.supportScenarios?.some(
        (declaration) =>
          declaration.eventId === frame.eventId && declaration.scenario.kind === "recover",
      )
    )
      fail("Bound starting-frame recovery requires physical state revalidation after restoration");
    const executor = createComboStartingFrameExecutor(
        input,
        frame.program,
        rules.dynamicTutorPolicy || components?.dynamic?.equipmentProtection
          ? {
              ...(rules.dynamicTutorPolicy
                ? { dynamicTutorPolicy: rules.dynamicTutorPolicy, sourceBasic: basic }
                : {}),
              ...(components?.dynamic?.equipmentProtection
                ? {
                    equipment: {
                      bindingHash: components?.dynamic?.equipmentProtection.executor.bindingHash,
                      hasteFor: (state, id) =>
                        Boolean(
                          components?.dynamic?.equipmentProtection?.programs.size &&
                          components?.dynamic?.equipmentProtection.executor
                            .keywordsFor(state as EquipmentProtectionState, id)
                            .includes("haste"),
                        ),
                    },
                  }
                : {}),
            }
          : undefined,
      ),
      event = parsed.events.find((event) => event.eventId === frame.eventId);
    if (!event) fail("Bound starting frame has no declared event");
    if (
      frame.program.rulesVerdict !== "accepted" ||
      frame.program.reasonCodes.length ||
      frame.program.startupPayment.status !== "known" ||
      frame.program.slots.some(
        (slot) =>
          slot.zones.length !== 1 ||
          !["hand", "battlefield", "graveyard", "command"].includes(slot.zones[0]),
      )
    )
      fail("Unsupported bound starting frame requirements");
    if (hash(event.manaCosts) !== hash([frame.program.startupPayment.expression]))
      fail("Starting frame payment differs from bound source payment");
    const expected = frame.program.slots.flatMap((slot) =>
        Array.from({ length: slot.quantity }, () => ({
          zone: slot.zones[0],
          physicalIds: parsed.state.cards
            .filter((card) => slot.oracleIds.includes(card.oracleId))
            .map((card) => card.physicalId)
            .sort(),
        })),
      ),
      normalize = (slots: Array<{ zone: string; physicalIds: string[] }>) =>
        slots
          .map((slot) => ({ ...slot, physicalIds: [...slot.physicalIds].sort() }))
          .sort((a, b) => hash(a).localeCompare(hash(b)));
    if (hash(normalize(expected)) !== hash(normalize(event.slots)))
      fail("Starting frame slots differ from original source regions or quantities");
    executors.set(frame.eventId, executor);
    bindings.push({
      eventId: frame.eventId,
      programHash: executor.programHash,
      inputHash: hash(input),
    });
  }
  return createPermanentTutorKernelFactory(
    basic,
    { ...parsed, schemaVersion: "SourceBoundTurnAccessModel@7" },
    rules,
    onCompilerSpend,
    {
      executors,
      ...(components ? { components } : {}),
      ...(physicalSupport ? { physicalSupport: true as const } : {}),
      bindings: bindings.sort((a, b) => a.eventId.localeCompare(b.eventId)),
      ...(physicalRecovery ? { physicalRecovery: true as const } : {}),
      ...(startupProgress
        ? {
            startupProgress: true as const,
            classPolicy: _equivalence,
            repeatedNames: new Set(
              basic.cardFacts
                .map((fact) => fact.faces.find((face) => face.faceIndex === 0)?.name ?? fact.name)
                .filter(
                  (name) =>
                    basic.cardFacts
                      .filter(
                        (fact) =>
                          (fact.faces.find((face) => face.faceIndex === 0)?.name ?? fact.name) ===
                          name,
                      )
                      .reduce((n, fact) => n + fact.quantity, 0) > 1,
                ),
            ),
            countTypes: [
              ...new Set(
                startingFrames.flatMap((frame) =>
                  frame.program.conditions.flatMap((condition) =>
                    condition.predicate?.kind === "battlefield-count"
                      ? [condition.predicate.cardType]
                      : [],
                  ),
                ),
              ),
            ].sort(),
          }
        : {}),
    },
  );
}

export function createSourceBoundTurnAccessStartingFrameV2KernelFactory(
  basic: Basic & { snapshot: { contentHash: string } },
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
  onCompilerSpend?: () => void,
) {
  const parsed = sourceBoundStartingFrameV2InputSchema.parse(raw);
  return createStartingFrameKernelFactory(basic, parsed, rules, onCompilerSpend, true);
}
