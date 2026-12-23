import { BOUND_ADDITIONAL_TUTOR_POLICY } from "../additional-cost-tutor";
import {
  executeBoundSupportUseV3,
  type PlanWindowState,
  payWindowCosts,
} from "../../kernel/plan-window-state";
import {
  reconcileDynamicTutorState,
  getDynamicTutorCharacteristics,
  compileBoundDynamicTutorProgram,
  compileBoundDynamicTutorEntryProgram,
  BOUND_DYNAMIC_TUTOR_EXECUTION_POLICY,
  type DynamicTutorState,
} from "../dynamic-tutor";
import {
  compileBoundComponentProgram,
  compileBoundPermanentTutorProgram,
  compileBoundPermanentTutorProgramV2,
  validatePhysicalAccessState,
} from "../access-window";
import { resolveAndVerifyPinnedRules } from "@/modules/data-foundation/semantics/compact-rules-reference";
import { createComboStartingFrameExecutor } from "../combo-readiness";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { createBoundManaExecutor, type ManaWindowState } from "../mana-window";
import {
  id,
  count,
  type Basic,
  copy,
  supportDeclarationSchema,
  PHYSICAL_RECOVERY_POLICY,
  type PhysicalRecoveryOptions,
  PHYSICAL_COMPONENT_RECOVERY_POLICY,
  PHYSICAL_COMPONENT_ADDITIONAL_RECOVERY_POLICY,
} from "./contracts-and-policies";

export function createBoundPhysicalRecoveryExecutor(
  rawBasic: Basic,
  options: PhysicalRecoveryOptions,
) {
  return createPhysicalRecoveryExecutor(rawBasic, options, false);
}

export function createBoundComponentPhysicalRecoveryExecutor(
  rawBasic: Basic,
  options: PhysicalRecoveryOptions,
) {
  return createPhysicalRecoveryExecutor(rawBasic, options, true);
}

export function declaredDynamicBody(
  basic: Basic,
  options: PhysicalRecoveryOptions,
  oracleId: string,
  faceIndex: number,
) {
  return Boolean(
    options.additionalTutorPolicy &&
    options.dynamicTutorSources?.some((ref) => {
      if (ref.oracleId !== oracleId) return false;
      const c = compileBoundDynamicTutorProgram(basic, ref);
      return c.supported && c.program.faceIndex === faceIndex;
    }),
  );
}

export function createPhysicalRecoveryExecutor(
  rawBasic: Basic,
  options: PhysicalRecoveryOptions,
  componentBodies: boolean,
) {
  if (
    options.additionalTutorPolicy !== undefined &&
    (!componentBodies || options.additionalTutorPolicy !== BOUND_ADDITIONAL_TUTOR_POLICY.version)
  )
    throw Error("Unknown extended recovery lifecycle");
  const selectedPolicy = options.additionalTutorPolicy
    ? PHYSICAL_COMPONENT_ADDITIONAL_RECOVERY_POLICY
    : componentBodies
      ? PHYSICAL_COMPONENT_RECOVERY_POLICY
      : PHYSICAL_RECOVERY_POLICY;
  const basic = structuredClone(rawBasic),
    declaration = supportDeclarationSchema.parse(options.declaration);
  if (declaration.scenario.kind !== "recover")
    throw new Error("Physical recovery requires a recovery declaration");
  const scenario = declaration.scenario,
    population = structuredClone(options.population),
    byPhysical = new Map(population.map((card) => [card.physicalId, card.oracleId]));
  if (
    byPhysical.size !== population.length ||
    declaration.sourcePhysicalId === scenario.targetPhysicalId
  )
    throw new Error("Invalid distinct physical recovery identities");
  const sourceId = byPhysical.get(declaration.sourcePhysicalId),
    targetId = byPhysical.get(scenario.targetPhysicalId),
    source = basic.cardFacts.find((fact) => fact.oracleId === sourceId),
    target = basic.cardFacts.find((fact) => fact.oracleId === targetId),
    card = basic.intrinsicCapabilities.cards.find((card) => card.oracleId === sourceId),
    binding = card?.abilities.find((binding) => binding.definitionId === declaration.definitionId);
  if (!source || !target || !card || !binding)
    throw new Error("Unbound physical recovery source or target");
  const ability = card.profile.abilities[Number(binding.pointer.split("/")[2])],
    face = source.faces.find((face) => face.faceIndex === ability.origin.faceIndex)!;
  if (!("queries" in ability) || !("quantities" in ability) || !("instructions" in ability))
    throw new Error("Physical recovery requires the complete bound instruction grammar");
  const instructions = ability.instructions.filter((instruction) => "operation" in instruction);
  if (instructions.length !== ability.instructions.length)
    throw new Error("Physical recovery does not support legacy instruction grammar");
  if (declaration.alternativeDefinitionId)
    throw new Error("Physical recovery alternative payment needs explicit cost-object choices");
  if (
    source.faces.length !== 1 ||
    card.profile.abilities.some(
      (other) =>
        other !== ability &&
        !(
          other.kind === "static" &&
          "instructions" in other &&
          other.instructions.every(
            (instruction) => "operation" in instruction && instruction.operation === "keyword",
          )
        ),
    )
  )
    throw new Error("Physical recovery source has additional unresolved obligations");
  if (ability.kind !== "spell" && ability.kind !== "triggered" && ability.kind !== "activated")
    throw new Error("Unsupported physical recovery operation kind");
  if (ability.kind !== "activated" && (!face.manaCost || face.cardTypes.includes("Land")))
    throw new Error("Physical recovery source deployment requires an explicit cast payment");
  const moves = instructions.filter((instruction) => instruction.operation === "move-zone");
  if (moves.length !== 1 || !("queries" in ability) || !("quantities" in ability))
    throw new Error("Physical recovery needs one complete bound move");
  const targetQueries = ability.queries.filter(
    (query) =>
      moves[0].queryKeys.includes(query.queryKey) &&
      query.kind === "objects" &&
      query.location.kind === "zone" &&
      query.location.zone === "graveyard",
  );
  if (
    targetQueries.length !== 1 ||
    targetQueries.some(
      (query) => query.kind !== "objects" || !["target", "chosen"].includes(query.selection),
    ) ||
    moves[0].quantityKeys.some(
      (key) =>
        !ability.quantities.some(
          (quantity) =>
            quantity.quantityKey === key && quantity.kind === "constant" && quantity.value === 1,
        ),
    )
  )
    throw new Error("Physical recovery needs one singular declared target");
  for (const instruction of instructions)
    if (
      instruction.operation === "lose-life" &&
      (!/^You lose life /i.test(instruction.statement) ||
        !instruction.queryKeys.some((key) =>
          ability.queries.some(
            (query) =>
              query.queryKey === key && query.kind === "players" && query.players === "you",
          ),
        ))
    )
      throw new Error("Physical recovery life payment is not bound to its controller");
  if (
    ability.kind === "spell" &&
    face.cardTypes.some((type) =>
      ["Artifact", "Creature", "Enchantment", "Planeswalker", "Battle", "Land"].includes(type),
    )
  )
    throw new Error("Physical recovery permanent casting needs an entry program");
  const resolved = resolveAndVerifyPinnedRules(options.reference, options.reader);
  for (const rule of selectedPolicy.rules)
    if (!resolved.allowedRuleSet.has(rule))
      throw new Error("Physical recovery rule basis is incomplete: " + rule);
  const mana = createBoundManaExecutor({
      ...options,
      basic,
      sourcePolicy: "BoundManaSourcePolicy@3",
    }),
    ref = { oracleId: source.oracleId, definitionId: declaration.definitionId },
    operation = {
      kind: "recover" as const,
      targetOracleId: target.oracleId,
      recastToBattlefield: scenario.recastToBattlefield,
    };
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
        fact = basic.cardFacts.find((fact) => fact.oracleId === oracle)!;
      if (permanent.tapped) result.tapped[oracle] = (result.tapped[oracle] ?? 0) + 1;
      else if (
        !fact.faces
          .find((face) => face.faceIndex === permanent.faceIndex)!
          .cardTypes.includes("Creature") ||
        fact.keywords.includes("Haste") ||
        Boolean(
          options.dynamicTutorPolicy &&
          getDynamicTutorCharacteristics(basic, state as DynamicTutorState, id).haste,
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
    graveyard: { [target.oracleId]: 1 },
    command: {},
    tapped: {},
    readyToTap: {},
    mana: { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 },
    life: 40,
  };
  probe[ability.kind === "activated" ? "battlefield" : "hand"][source.oracleId] = 1;
  if (ability.kind === "activated") probe.readyToTap![source.oracleId] = 1;
  const eager = executeBoundSupportUseV3(basic, probe, ref, operation);
  if (eager.unsupported) throw new Error("Unsupported physical recovery source: " + eager.reason);
  const destination =
      instructions.find((instruction) => instruction.operation === "move-zone")?.statement ?? "",
    targetEnters =
      /\b(?:on)?to the battlefield\b/i.test(destination) || scenario.recastToBattlefield;
  if (/\b(?:tapped|untapped|copy|copies|counters?|transformed|face down)\b/i.test(destination))
    throw new Error("Recovery effect needs additional entry-state transitions");
  let entersTapped = false;
  if (targetEnters) {
    const compiled = mana.compile({ oracleId: target.oracleId, faceIndex: 0 });
    if (compiled.supported && compiled.program.sourceKind !== "ritual")
      entersTapped = compiled.program.entersTapped;
    else {
      const candidates = basic.intrinsicCapabilities.cards
          .find((card) => card.oracleId === target.oracleId)!
          .abilities.map((binding) =>
            (options.permanentTutorPolicy
              ? compileBoundPermanentTutorProgramV2
              : compileBoundPermanentTutorProgram)(basic, {
              oracleId: target.oracleId,
              definitionId: binding.definitionId,
            }),
          ),
        supported = candidates.find(
          (result) =>
            result.supported &&
            (result.program.sourceMode === "activated" || result.program.optionalSearch),
        );
      if (!supported) {
        if (!componentBodies)
          throw new Error("Recovery target entry obligations require a complete lifecycle program");
        const body = compileBoundComponentProgram(basic, {
          oracleId: target.oracleId,
          faceIndex: 0,
        });
        if (!body.supported)
          throw new Error("Recovery component entry obligations: " + body.reason);
        entersTapped = body.program.entersTapped;
      }
    }
  }
  const closedBattlefieldBodies = new Map<string, boolean>();
  function hasClosedBattlefieldBody(oracleId: string, faceIndex: number) {
    const key = oracleId + ":" + faceIndex,
      cached = closedBattlefieldBodies.get(key);
    if (cached !== undefined) return cached;
    if (oracleId === sourceId && faceIndex === face.faceIndex) {
      closedBattlefieldBodies.set(key, true);
      return true;
    }
    const compiled = mana.compile({ oracleId, faceIndex });
    let closed = compiled.supported && compiled.program.sourceKind !== "ritual";
    if (!closed) {
      const bindings =
        basic.intrinsicCapabilities.cards.find((card) => card.oracleId === oracleId)?.abilities ??
        [];
      closed = bindings.some((binding) => {
        const compiled = (
          options.permanentTutorPolicy
            ? compileBoundPermanentTutorProgramV2
            : compileBoundPermanentTutorProgram
        )(basic, { oracleId, definitionId: binding.definitionId });
        return compiled.supported && compiled.program.faceIndex === faceIndex;
      });
    }
    if (!closed && componentBodies)
      closed = compileBoundComponentProgram(basic, { oracleId, faceIndex }).supported;
    if (!closed && options.dynamicTutorPolicy && options.dynamicEntryOracleIds?.includes(oracleId))
      closed = compileBoundDynamicTutorEntryProgram(basic, oracleId).supported;
    if (!closed) closed = declaredDynamicBody(basic, options, oracleId, faceIndex);
    closedBattlefieldBodies.set(key, closed);
    return closed;
  }
  const bindingHash = hash({
    policy: selectedPolicy,
    declaration,
    population,
    facts: basic.cardFacts,
    profiles: basic.intrinsicCapabilities.cards,
    rules: resolved.reference,
    ...(options.dynamicTutorPolicy
      ? { dynamicTutorPolicy: BOUND_DYNAMIC_TUTOR_EXECUTION_POLICY }
      : {}),
  });
  return {
    bindingHash,
    execute(
      initial: ManaWindowState,
      startupCosts: string[],
      restartFrame?: ReturnType<typeof createComboStartingFrameExecutor>,
    ) {
      mana.validateState(initial);
      if (
        hash([...initial.cards].sort((a, b) => a.physicalId.localeCompare(b.physicalId))) !==
        hash([...population].sort((a, b) => a.physicalId.localeCompare(b.physicalId)))
      )
        throw new Error("Physical recovery population binding mismatch");
      const resolutions: Array<{ state: ManaWindowState; evidenceIds: string[] }> = [],
        transitions: Array<{ state: ManaWindowState; evidenceIds: string[] }> = [],
        body = {
          schemaVersion: options.additionalTutorPolicy
            ? ("BoundPhysicalRecoveryWindow@3" as const)
            : componentBodies
              ? ("BoundPhysicalRecoveryWindow@2" as const)
              : ("BoundPhysicalRecoveryWindow@1" as const),
          visibility: "internal" as const,
          scope: selectedPolicy.scope,
          policyVersion: selectedPolicy.version,
          bindingHash,
          inputHash: hash({
            bindingHash,
            initial,
            startupCosts,
            restartFrameHash: restartFrame?.programHash ?? null,
          }),
        };
      const finish = (status: "ready" | "not-ready" | "unsupported", reasonCodes: string[]) => ({
        ...body,
        status,
        reasonCodes,
        resolutions,
        transitions: status === "unsupported" ? [] : transitions,
      });
      if (
        initial.battlefield.some(
          (id) => !hasClosedBattlefieldBody(byPhysical.get(id)!, initial.permanents[id].faceIndex),
        )
      )
        return finish("unsupported", ["unmodeled-battlefield-recovery-obligation"]);
      if (!initial.battlefield.includes(scenario.targetPhysicalId))
        return finish("not-ready", ["declared-removed-target-not-on-battlefield"]);
      if (scenario.threatRemoval === "destroy" && target.keywords.includes("Indestructible"))
        return finish("unsupported", [
          "declared-destruction-is-prevented-by-native-indestructible",
        ]);
      if (ability.kind === "activated") {
        const permanent = initial.permanents[declaration.sourcePhysicalId];
        if (!permanent || permanent.faceIndex !== face.faceIndex)
          return finish("not-ready", ["physical-recovery-source-absent"]);
        if (
          "costs" in ability &&
          ability.costs.some((cost) => cost.kind === "tap-source") &&
          (permanent.tapped ||
            (face.cardTypes.includes("Creature") &&
              !source.keywords.includes("Haste") &&
              !(
                options.dynamicTutorPolicy &&
                getDynamicTutorCharacteristics(
                  basic,
                  initial as DynamicTutorState,
                  declaration.sourcePhysicalId,
                ).haste
              ) &&
              permanent.controllerSinceTurn >= initial.turn))
        )
          return finish("not-ready", ["physical-recovery-source-not-ready"]);
      } else if (!initial.hand.includes(declaration.sourcePhysicalId))
        return finish("not-ready", ["physical-recovery-source-not-in-hand"]);
      else if (
        initial.phase !== "main" &&
        !face.cardTypes.includes("Instant") &&
        !source.keywords.includes("Flash")
      )
        return finish("not-ready", ["physical-recovery-source-cannot-cast-in-response"]);
      if (restartFrame && restartFrame.startupPaymentHash !== hash(startupCosts))
        throw new Error("Recovery startup payment binding mismatch");
      const initialFrame = restartFrame?.execute(initial);
      if (initialFrame?.status === "unsupported")
        return finish("unsupported", initialFrame.reasonCodes);
      if (initialFrame && initialFrame.status !== "ready")
        return finish("not-ready", ["initial-source-starting-frame-not-met"]);
      const project = (state: PlanWindowState) =>
        ["hand", "battlefield", "graveyard", "exile", "command"].map((zone) =>
          basic.cardFacts.map((fact) => state[zone as "hand"]?.[fact.oracleId] ?? 0),
        );
      for (const paid of initialFrame
        ? initialFrame.transitions.map((row) => row.state)
        : payWindowCosts(counts(initial), startupCosts)) {
        const removed = structuredClone(initial);
        removed.mana = paid.mana;
        removed.life = paid.life;
        removed.battlefield = removed.battlefield.filter((id) => id !== scenario.targetPhysicalId);
        delete removed.permanents[scenario.targetPhysicalId];
        removed[scenario.threatRemoval === "destroy" ? "graveyard" : "exile"].push(
          scenario.targetPhysicalId,
        );
        if (options.dynamicTutorPolicy)
          Object.assign(
            removed,
            reconcileDynamicTutorState(
              basic,
              initial as DynamicTutorState,
              removed as DynamicTutorState,
              [scenario.targetPhysicalId],
            ),
          );
        if (!removed.graveyard.includes(scenario.targetPhysicalId)) continue;
        const result = executeBoundSupportUseV3(basic, counts(removed), ref, operation);
        if (result.unsupported)
          return finish("unsupported", [
            result.reason ?? "unsupported-physical-recovery-operation",
          ]);
        for (const row of result.transitions) {
          const next = structuredClone(removed);
          next.mana = row.state.mana;
          next.life = row.state.life;
          const move = (
            id: string,
            from: "hand" | "graveyard",
            to: "hand" | "battlefield" | "graveyard",
          ) => {
            if (!next[from].includes(id))
              throw new Error("Physical recovery source zone underflow");
            next[from] = next[from].filter((value) => value !== id);
            next[to].push(id);
          };
          if (ability.kind === "activated") {
            if ("costs" in ability && ability.costs.some((cost) => cost.kind === "tap-source"))
              next.permanents[declaration.sourcePhysicalId].tapped = true;
          } else {
            move(
              declaration.sourcePhysicalId,
              "hand",
              ability.kind === "triggered" ? "battlefield" : "graveyard",
            );
            if (ability.kind === "triggered")
              next.permanents[declaration.sourcePhysicalId] = {
                faceIndex: face.faceIndex,
                enteredTurn: next.turn,
                controllerSinceTurn: next.turn,
                tapped: false,
              };
          }
          move(scenario.targetPhysicalId, "graveyard", targetEnters ? "battlefield" : "hand");
          if (targetEnters)
            next.permanents[scenario.targetPhysicalId] = {
              faceIndex: 0,
              enteredTurn: next.turn,
              controllerSinceTurn: next.turn,
              tapped: entersTapped,
            };
          for (const id of [declaration.sourcePhysicalId, scenario.targetPhysicalId])
            if (next.battlefield.includes(id)) {
              const face = basic.cardFacts
                .find((fact) => fact.oracleId === byPhysical.get(id))!
                .faces.find((face) => face.faceIndex === next.permanents[id].faceIndex)!;
              if (
                face.supertypes.includes("Legendary") &&
                next.battlefield.some(
                  (other) =>
                    other !== id &&
                    basic.cardFacts
                      .find((fact) => fact.oracleId === byPhysical.get(other))!
                      .faces.find((face) => face.faceIndex === next.permanents[other].faceIndex)!
                      .name === face.name,
                )
              )
                return finish("unsupported", ["recovery-entry-needs-legend-rule-choice"]);
            }
          if (options.dynamicTutorPolicy) {
            Object.assign(
              next,
              reconcileDynamicTutorState(
                basic,
                removed as DynamicTutorState,
                next as DynamicTutorState,
              ),
            );
            if (ability.kind === "triggered") {
              const entry = compileBoundDynamicTutorEntryProgram(basic, source.oracleId);
              if (!entry.supported)
                return finish("unsupported", ["recovery-source-entry-receipt-unmodeled"]);
              const p = next.permanents[declaration.sourcePhysicalId];
              (next as DynamicTutorState).dynamicEntryReceipts ??= {};
              (next as DynamicTutorState).dynamicEntryReceipts![declaration.sourcePhysicalId] = {
                entryProgramHash: entry.program.programHash,
                faceIndex: p.faceIndex,
                enteredTurn: p.enteredTurn,
                controllerSinceTurn: p.controllerSinceTurn,
              };
            }
            mana.validateState(next);
          }
          validatePhysicalAccessState(basic, next);
          if (hash(project(counts(next))) !== hash(project(row.state)))
            return finish("unsupported", ["recovery-count-operation-has-unmapped-physical-costs"]);
          resolutions.push({ state: structuredClone(next), evidenceIds: [...row.evidenceIds] });
          if (resolutions.length > selectedPolicy.maximumStates)
            throw new Error("Physical recovery resolution budget exceeded; no partial result");
          if (!next.battlefield.includes(scenario.targetPhysicalId)) continue;
          if (restartFrame) {
            const restart = restartFrame.execute(next);
            if (restart.programHash !== restartFrame.programHash)
              throw new Error("Recovery restart frame binding mismatch");
            if (restart.status === "unsupported") return finish("unsupported", restart.reasonCodes);
            for (const paid of restart.transitions)
              transitions.push({ state: paid.state, evidenceIds: [...row.evidenceIds] });
          } else
            for (const remaining of payWindowCosts(counts(next), startupCosts))
              transitions.push({
                state: { ...structuredClone(next), mana: remaining.mana, life: remaining.life },
                evidenceIds: [...row.evidenceIds],
              });
          if (transitions.length > selectedPolicy.maximumStates)
            throw new Error("Physical recovery restart budget exceeded; no partial result");
        }
      }
      return finish(
        transitions.length ? "ready" : "not-ready",
        transitions.length ? [] : ["physical-restoration-or-restart-not-met"],
      );
    },
  };
}
