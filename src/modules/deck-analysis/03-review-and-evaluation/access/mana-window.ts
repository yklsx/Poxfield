import {
  createBoundEquipmentProtectionExecutor,
  BOUND_EQUIPMENT_PROTECTION_POLICY,
  type EquipmentProtectionState,
} from "./equipment-protection";
import {
  compileBoundAttachmentDrawProgram,
  BOUND_ATTACHMENT_DRAW_POLICY,
} from "./attachment-draw-access";
import { z } from "zod";
import {
  compileBoundScheduledDrawProgram,
  BOUND_SCHEDULED_DRAW_POLICY,
} from "./scheduled-draw-access";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import {
  type PinnedRulesReference,
  type CompactArtifactReader,
} from "@/modules/data-foundation/semantics/compact-rules-reference";
import {
  executeBoundAccessSequence,
  compileBoundPermanentTutorProgram,
  compileBoundPermanentTutorProgramV2,
  BOUND_PERMANENT_TUTOR_POLICY,
} from "./access-window";
import { compileBoundComponentProgram, BOUND_COMPONENT_DEPLOYMENT_POLICY } from "./access-window";
import {
  compileBoundDynamicTutorProgram,
  compileBoundDynamicTutorEntryProgram,
  validateDynamicTutorState,
  reconcileDynamicTutorState,
  getDynamicTutorCharacteristics,
  BOUND_DYNAMIC_TUTOR_EXECUTION_POLICY,
  type DynamicTutorState,
} from "./dynamic-tutor";
import {
  payWindowCosts,
  payPermissionCastingCost,
  permissionCastingPaymentFlagsSchema,
  PERMISSION_CASTING_PAYMENT_POLICY,
} from "../kernel/plan-window-state";
import {
  createBoundManaCompiler,
  MANA_POOL_COLORS as colors,
  manaWindowPermanentSchema as permanentSchema,
  zeroManaPool as zero,
  type ManaWindowState,
} from "./mana-source-compiler";

export type { ManaWindowState };

type Basic = Parameters<typeof executeBoundAccessSequence>[0];
const natural = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const actionSchema = z.discriminatedUnion("kind", [
  z
    .object({ kind: z.literal("deploy"), physicalId: z.string().min(1), faceIndex: natural })
    .strict(),
  z
    .object({
      kind: z.literal("activate"),
      physicalId: z.string().min(1),
      modeId: z.string().min(1),
    })
    .strict(),
  z
    .object({ kind: z.literal("cast-ritual"), physicalId: z.string().min(1), faceIndex: natural })
    .strict(),
  z
    .object({ kind: z.literal("begin-next-turn"), discardPhysicalIds: z.array(z.string().min(1)) })
    .strict(),
]);
type Action = z.infer<typeof actionSchema>;

/** Explicit source and rules are verified before compiling. No card-name rules,
 * score inputs, database writes, or implicit current-rule selection. This kernel
 * models only the declared solitaire resources and ordered natural draws. */
export function createBoundManaExecutor(options: {
  basic: Basic;
  reference: PinnedRulesReference;
  reader: CompactArtifactReader;
  sourcePolicy?: "BoundManaSourcePolicy@1" | "BoundManaSourcePolicy@2" | "BoundManaSourcePolicy@3";
  permanentTutorPolicy?: "BoundPermanentTutorPolicy@2";
  dynamicTutorPolicy?: "BoundDynamicTutorExecutionPolicy@1";
  dynamicTutorSources?: Array<{ oracleId: string; definitionId: string }>;
  dynamicEntryOracleIds?: string[];
  equipmentProtectionPolicy?: "BoundEquipmentProtectionPolicy@1";
  equipmentProtectionSources?: Array<{ oracleId: string; definitionId: string }>;
  equipmentCompanionSources?: Array<{ oracleId: string; definitionId: string }>;
  permanentTutorSources?: Array<{ oracleId: string; definitionId: string }>;
  componentSources?: Array<{ oracleId: string; faceIndex: number }>;
  attachmentDrawPolicy?: "BoundAttachmentDrawPolicy@1";
  attachmentDrawSources?: Array<{ oracleId: string; definitionId: string }>;
  scheduledDrawPolicy?: "BoundScheduledDrawPolicy@1";
  scheduledDrawSources?: Array<{ oracleId: string; definitionId: string }>;
}) {
  const sourcePolicy = z
    .enum(["BoundManaSourcePolicy@1", "BoundManaSourcePolicy@2", "BoundManaSourcePolicy@3"])
    .parse(options.sourcePolicy ?? "BoundManaSourcePolicy@1");
  if (
    options.permanentTutorPolicy !== undefined &&
    options.permanentTutorPolicy !== "BoundPermanentTutorPolicy@2"
  )
    throw new Error("Unknown permanent tutor compiler policy");
  if (
    (options.dynamicTutorPolicy !== undefined &&
      options.dynamicTutorPolicy !== BOUND_DYNAMIC_TUTOR_EXECUTION_POLICY.version) ||
    (!options.dynamicTutorPolicy && (options.dynamicTutorSources || options.dynamicEntryOracleIds))
  )
    throw new Error("Dynamic resources require their explicit policy");
  if (options.dynamicTutorPolicy && sourcePolicy !== "BoundManaSourcePolicy@3")
    throw new Error("Dynamic resources require explicit source policy @3");
  if (
    (options.attachmentDrawPolicy !== undefined &&
      options.attachmentDrawPolicy !== BOUND_ATTACHMENT_DRAW_POLICY.version) ||
    (!options.attachmentDrawPolicy && options.attachmentDrawSources)
  )
    throw Error("Attachment bodies require their explicit policy");
  if (options.attachmentDrawPolicy && sourcePolicy !== "BoundManaSourcePolicy@3")
    throw Error("Attachment sources require source policy @3");
  if (
    (options.scheduledDrawPolicy !== undefined &&
      options.scheduledDrawPolicy !== BOUND_SCHEDULED_DRAW_POLICY.version) ||
    (!options.scheduledDrawPolicy && options.scheduledDrawSources)
  )
    throw Error("Scheduled draw bodies require their explicit resource policy");
  if (options.scheduledDrawPolicy && sourcePolicy !== "BoundManaSourcePolicy@3")
    throw Error("Scheduled draw bodies require source policy @3");
  if (
    (options.equipmentProtectionPolicy !== undefined &&
      options.equipmentProtectionPolicy !== BOUND_EQUIPMENT_PROTECTION_POLICY.version) ||
    (!options.equipmentProtectionPolicy &&
      (options.equipmentProtectionSources || options.equipmentCompanionSources))
  )
    throw Error("Equipment protection requires its explicit resource policy");
  const basic = structuredClone(options.basic);
  const equipment = options.equipmentProtectionPolicy
    ? createBoundEquipmentProtectionExecutor(basic, options.equipmentProtectionSources ?? [], {
        reference: options.reference,
        reader: options.reader,
        sourceRuntime: "SourceEquipmentProtectionRuntime@1",
        companionSources: options.equipmentCompanionSources,
      })
    : null;
  if (options.permanentTutorSources && sourcePolicy !== "BoundManaSourcePolicy@3")
    throw new Error("Permanent tutor lifecycle requires its explicit resource policy");
  if (options.componentSources && sourcePolicy !== "BoundManaSourcePolicy@3")
    throw new Error("Component lifecycle requires its explicit resource policy");
  const extraRequiredRules = [
    ...(options.permanentTutorSources ? BOUND_PERMANENT_TUTOR_POLICY.rules : []),
    ...(options.componentSources ? BOUND_COMPONENT_DEPLOYMENT_POLICY.rules : []),
    ...(options.dynamicTutorPolicy ? BOUND_DYNAMIC_TUTOR_EXECUTION_POLICY.resolution.rules : []),
    ...(options.scheduledDrawPolicy ? BOUND_SCHEDULED_DRAW_POLICY.rules : []),
    ...(options.attachmentDrawPolicy ? BOUND_ATTACHMENT_DRAW_POLICY.rules : []),
  ];
  const { facts, rules, compile } = createBoundManaCompiler({
    basic,
    reference: options.reference,
    reader: options.reader,
    sourcePolicy,
    extraRequiredRules,
  });
  const permanentTutors = new Set<string>();
  const dynamicTutors = new Set<string>(),
    dynamicBodies = new Map<string, string>();
  for (const ref of options.dynamicTutorSources ?? []) {
    const c = compileBoundDynamicTutorProgram(basic, ref);
    if (!c.supported) throw new Error("Unsupported dynamic source lifecycle: " + c.reason);
    if (c.program.sourceMode === "activated")
      dynamicTutors.add(ref.oracleId + ":" + c.program.faceIndex);
  }
  for (const oracleId of options.dynamicEntryOracleIds ?? []) {
    const c = compileBoundDynamicTutorEntryProgram(basic, oracleId);
    if (!c.supported) throw new Error("Unsupported dynamic entry lifecycle: " + c.reason);
    dynamicBodies.set(oracleId, c.program.programHash);
  }
  const components = new Set<string>();
  for (const ref of options.componentSources ?? []) {
    const compiled = compileBoundComponentProgram(basic, ref);
    if (!compiled.supported)
      throw new Error("Unsupported declared component lifecycle: " + compiled.reason);
    components.add(ref.oracleId + ":" + ref.faceIndex);
  }
  const attachmentBodies = new Set<string>();
  for (const ref of options.attachmentDrawSources ?? []) {
    const compiled = compileBoundAttachmentDrawProgram(basic, ref);
    if (!compiled.supported) throw Error("Unsupported attachment body: " + compiled.reason);
    attachmentBodies.add(ref.oracleId + ":" + compiled.program.source.faceIndex);
  }
  const scheduledBodies = new Set<string>();
  for (const ref of options.scheduledDrawSources ?? []) {
    const compiled = compileBoundScheduledDrawProgram(basic, ref);
    if (!compiled.supported)
      throw Error("Unsupported scheduled body lifecycle: " + compiled.reason);
    scheduledBodies.add(ref.oracleId + ":" + compiled.program.source.faceIndex);
  }
  for (const ref of options.permanentTutorSources ?? []) {
    const compiled = (
      options.permanentTutorPolicy
        ? compileBoundPermanentTutorProgramV2
        : compileBoundPermanentTutorProgram
    )(basic, ref);
    if (!compiled.supported)
      throw new Error("Unsupported declared permanent tutor lifecycle: " + compiled.reason);
    permanentTutors.add(ref.oracleId + ":" + compiled.program.faceIndex);
  }
  function validateState(state: ManaWindowState) {
    if (
      !equipment &&
      ("physicalProtectionCounters" in state ||
        "physicalProtectionHexproofUntilTurn" in state ||
        "protectionAttachments" in state ||
        "protectionPreparationHistory" in state)
    )
      throw Error("Equipment state requires explicit resource policy");
    if (
      !options.dynamicTutorPolicy &&
      ("tutorContinuousEffects" in state || "dynamicEntryReceipts" in state)
    )
      throw new Error("Dynamic state requires its explicit resource policy");
    if (
      options.dynamicTutorPolicy &&
      !(
        state.turn === 0 &&
        !state.battlefield.length &&
        !(state as DynamicTutorState).tutorContinuousEffects?.length &&
        !Object.keys((state as DynamicTutorState).dynamicEntryReceipts ?? {}).length
      )
    )
      validateDynamicTutorState(basic, state as DynamicTutorState);
    executeBoundAccessSequence(basic, state, []);
    if (
      !Number.isSafeInteger(state.turn) ||
      state.turn < 0 ||
      ![0, 1].includes(state.landsPlayedThisTurn) ||
      !["multiplayer", "duel-starting-player"].includes(state.drawRule) ||
      state.battlefield.length !== Object.keys(state.permanents).length ||
      Object.keys(state.permanents).some((id) => !state.battlefield.includes(id))
    )
      throw new Error("Invalid mana window state");
    for (const id of state.battlefield) {
      const permanent = permanentSchema.parse(state.permanents[id]);
      const oracleId = state.cards.find((card) => card.physicalId === id)!.oracleId;
      if (
        !state.turn ||
        permanent.enteredTurn < 1 ||
        permanent.enteredTurn > permanent.controllerSinceTurn ||
        permanent.controllerSinceTurn > state.turn ||
        !facts.get(oracleId)!.faces.some((face) => face.faceIndex === permanent.faceIndex)
      ) {
        throw new Error("Invalid permanent resource state");
      }
    }
  }
  function battlefieldReason(state: ManaWindowState): string | null {
    for (const id of state.battlefield) {
      const check = compile({
        oracleId: state.cards.find((card) => card.physicalId === id)!.oracleId,
        faceIndex: state.permanents[id].faceIndex,
      });
      const oracleId = state.cards.find((card) => card.physicalId === id)!.oracleId;
      const receipt = (state as DynamicTutorState).dynamicEntryReceipts?.[id],
        dynamicBody =
          options.dynamicTutorPolicy &&
          receipt &&
          dynamicBodies.get(oracleId) === receipt.entryProgramHash;
      if (
        !check.supported &&
        !permanentTutors.has(oracleId + ":" + state.permanents[id].faceIndex) &&
        !components.has(oracleId + ":" + state.permanents[id].faceIndex) &&
        !dynamicTutors.has(oracleId + ":" + state.permanents[id].faceIndex) &&
        !attachmentBodies.has(oracleId + ":" + state.permanents[id].faceIndex) &&
        !scheduledBodies.has(oracleId + ":" + state.permanents[id].faceIndex) &&
        !Boolean(
          equipment?.programs.some(
            (p) =>
              p.source.oracleId === oracleId &&
              p.source.faceIndex === state.permanents[id].faceIndex,
          ),
        ) &&
        !dynamicBody
      )
        return check.reason;
    }
    return null;
  }
  function execute(
    initial: ManaWindowState,
    rawAction: Action,
    deferNaturalDraw = false,
    castingPermission?: z.infer<typeof permissionCastingPaymentFlagsSchema>,
  ) {
    validateState(initial);
    const action = actionSchema.parse(rawAction);
    const state = structuredClone(initial);
    const result = (
      transitions: ManaWindowState[],
      unsupported = false,
      reason: string | null = null,
      pendingNaturalDraws = 0,
    ) => ({
      schemaVersion: castingPermission
        ? ("BoundManaResolution@2" as const)
        : ("BoundManaResolution@1" as const),
      ...(castingPermission
        ? {
            castingPaymentPolicyVersion: PERMISSION_CASTING_PAYMENT_POLICY.version,
            castingPayment: castingPermission,
          }
        : {}),
      scope: "ordered-solitaire-mana-window" as const,
      transitions: options.dynamicTutorPolicy
        ? transitions.map((next) => reconcileDynamicTutorState(basic, initial, next))
        : transitions,
      unsupported,
      reason,
      rules,
      pendingNaturalDraws,
      assumptions: [
        "No outside continuous effects, replacement effects, opponent actions or extra turns",
        "Only compiled source lifecycle and alternative modes",
        "Declared ordered library and ordinary maximum hand size",
      ],
    });
    const closedBattlefieldReason = battlefieldReason(state);
    if (closedBattlefieldReason !== null) return result([], true, closedBattlefieldReason);
    if (action.kind === "begin-next-turn") {
      if (state.phase !== "main")
        return result([], true, "Advancing a response window needs its enclosing turn sequence");
      const required = state.turn ? Math.max(0, state.hand.length - 7) : 0;
      if (action.discardPhysicalIds.length !== required)
        return result([], true, "Cleanup requires the declared hand-size discard choice");
      if (
        new Set(action.discardPhysicalIds).size !== required ||
        action.discardPhysicalIds.some((id) => !state.hand.includes(id))
      )
        return result([]);
      if (!state.turn && state.hand.length > 7)
        return result([], true, "Opening hand and mulligan setup is not established");
      for (const id of action.discardPhysicalIds) {
        state.hand = state.hand.filter((value) => value !== id);
        state.graveyard.push(id);
      }
      if (state.turn >= Number.MAX_SAFE_INTEGER) throw new Error("Mana turn counter overflow");
      state.turn++;
      state.mana = zero();
      state.landsPlayedThisTurn = 0;
      Object.values(state.permanents).forEach((permanent) => {
        permanent.tapped = false;
      });
      if (state.drawRule === "multiplayer" || state.turn > 1) {
        // A probability compiler must create chance AFTER cleanup and untapping.
        // It consumes this pending draw before exposing another decision.
        if (deferNaturalDraw) return result([state], false, null, 1);
        const drawn = state.library.shift();
        if (!drawn) return result([], false, "Mandatory natural draw cannot complete");
        state.hand.push(drawn);
        if (!state.knownPhysicalIds.includes(drawn)) state.knownPhysicalIds.push(drawn);
      }
      return result([state]);
    }
    const physical = state.cards.find((card) => card.physicalId === action.physicalId);
    if (!physical) throw new Error("Unknown physical mana source");
    if (!state.turn) return result([]);
    const permanent = state.permanents[physical.physicalId];
    if (action.kind === "activate" && !permanent) return result([]);
    const compiled = compile({
      oracleId: physical.oracleId,
      faceIndex: action.kind === "activate" ? permanent.faceIndex : action.faceIndex,
    });
    if (!compiled.supported) return result([], true, compiled.reason);
    const program = compiled.program;
    if (action.kind === "deploy") {
      if (
        program.sourceKind === "ritual" ||
        !state.hand.includes(physical.physicalId) ||
        state.phase !== "main"
      )
        return result([]);
      if (program.sourceKind === "land" && state.landsPlayedThisTurn) return result([]);
      const paid =
        program.sourceKind === "land"
          ? [state]
          : castingPermission
            ? payCasting(state, program.deploymentCost!, castingPermission)
            : pay(state, [program.deploymentCost!]);
      return result(
        paid.map((next) => {
          next.hand = next.hand.filter((id) => id !== physical.physicalId);
          next.battlefield.push(physical.physicalId);
          next.permanents[physical.physicalId] = {
            faceIndex: program.faceIndex,
            enteredTurn: next.turn,
            controllerSinceTurn: next.turn,
            tapped: program.entersTapped,
          };
          if (program.sourceKind === "land") next.landsPlayedThisTurn++;
          return next;
        }),
      );
    }
    const mode =
      action.kind === "activate"
        ? program.modes.find((mode) => mode.modeId === action.modeId)
        : program.modes[0];
    if (!mode) throw new Error("Invalid mana activation mode binding");
    if (action.kind === "activate") {
      if (
        program.sourceKind === "ritual" ||
        (mode.tap &&
          (permanent.tapped ||
            (program.creature &&
              !(
                program.haste ||
                (options.dynamicTutorPolicy &&
                  getDynamicTutorCharacteristics(basic, state, physical.physicalId).haste) ||
                Boolean(
                  equipment?.programs.length &&
                  equipment
                    .keywordsFor(state as EquipmentProtectionState, physical.physicalId)
                    .includes("haste"),
                )
              ) &&
              permanent.controllerSinceTurn >= state.turn)))
      )
        return result([]);
    } else if (
      program.sourceKind !== "ritual" ||
      !state.hand.includes(physical.physicalId) ||
      (state.phase === "response" && !program.instant)
    )
      return result([]);
    const costs = action.kind === "cast-ritual" ? [program.deploymentCost!] : mode.costStrings;
    const nextStates: ManaWindowState[] = [];
    for (const paid of castingPermission
      ? payCasting(state, program.deploymentCost!, castingPermission)
      : pay(state, costs))
      for (const production of mode.production) {
        const next = structuredClone(paid);
        if (action.kind === "cast-ritual")
          next.hand = next.hand.filter((id) => id !== physical.physicalId);
        else if (mode.tap) next.permanents[physical.physicalId].tapped = true;
        if (action.kind === "cast-ritual" || mode.sacrifice) {
          next.battlefield = next.battlefield.filter((id) => id !== physical.physicalId);
          delete next.permanents[physical.physicalId];
          next.graveyard.push(physical.physicalId);
        }
        for (const color of colors) {
          next.mana[color] += production[color];
          if (!Number.isSafeInteger(next.mana[color])) throw new Error("Mana resource overflow");
        }
        nextStates.push(next);
      }
    return result([...new Map(nextStates.map((next) => [hash(next), next])).values()]);
  }
  function payCasting(
    state: ManaWindowState,
    printedManaCost: string,
    flags: z.infer<typeof permissionCastingPaymentFlagsSchema>,
  ) {
    const result = payPermissionCastingCost(
      {
        hand: {},
        battlefield: {},
        graveyard: {},
        command: {},
        tapped: {},
        mana: state.mana,
        life: state.life,
      },
      printedManaCost,
      [],
      flags,
    );
    return result.states.map((payment) => ({
      ...structuredClone(state),
      mana: payment.mana,
      life: payment.life,
    }));
  }
  function pay(state: ManaWindowState, costs: string[]): ManaWindowState[] {
    const payments = payWindowCosts(
      {
        hand: {},
        battlefield: {},
        graveyard: {},
        command: {},
        tapped: {},
        mana: state.mana,
        life: state.life,
      },
      costs.length ? costs : ["{0}"],
    );
    return payments.map((payment) => ({
      ...structuredClone(state),
      mana: payment.mana,
      life: payment.life,
    }));
  }
  return {
    compile,
    validateState,
    validateBattlefield: (state: ManaWindowState) => {
      validateState(state);
      const reason = battlefieldReason(state);
      return { supported: reason === null, reason };
    },
    executeWithCastingPermission: (
      state: ManaWindowState,
      rawAction: Action,
      rawFlags: unknown,
    ) => {
      if (sourcePolicy !== "BoundManaSourcePolicy@3")
        throw new Error("Casting permissions require the explicit source policy @3");
      const flags = permissionCastingPaymentFlagsSchema.parse(rawFlags),
        action = actionSchema.parse(rawAction);
      if (action.kind !== "deploy" && action.kind !== "cast-ritual")
        throw new Error("A casting permission does not change activation or turn costs");
      return execute(state, action, false, flags);
    },
    execute: (state: ManaWindowState, action: Action) => execute(state, action),
    rules,
    prepareNextTurn: (state: ManaWindowState, discardPhysicalIds: string[]) =>
      execute(state, { kind: "begin-next-turn", discardPhysicalIds }, true),
  };
}
