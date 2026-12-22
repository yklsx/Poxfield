import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { z } from "zod";
import { roleModeAllocationSchema } from "../roles/role-mode-contracts";
const text = z.string().min(1),
  sha = z.string().regex(/^[a-f0-9]{64}$/),
  count = z.number().int().nonnegative().safe();
export const resourceAccessGrantProgramSchema = z
  .strictObject({
    schemaVersion: z.literal("ResourceAccessGrantProgram@1"),
    policyVersion: z.literal("ResourcePermissionGrantPolicy@1"),
    policyHash: sha,
    projectionPolicyHash: sha,
    visibility: z.literal("internal"),
    oracleId: text,
    faceIndex: count,
    definitionId: text,
    locator: text,
    profileHash: sha,
    semanticKey: sha,
    evidenceIds: z.array(text).min(1),
    sourceOwner: z.enum(["you", "target-opponent"]),
    printedManaCost: text,
    instant: z.boolean(),
    nominalExileCount: count,
    nominalGrantCount: count,
    permission: z.enum(["cast", "play"]),
    allowsLandPlay: z.boolean(),
    castingPayment: z.enum(["normal-cost", "without-mana-cost"]),
    manaSpendingPermission: z.enum(["ordinary", "any-color"]),
    permissionDeadline: z.enum([
      "current-turn-end",
      "next-controller-turn-end",
      "during-resolution",
    ]),
    sourceModeReceipt: roleModeAllocationSchema,
  })
  .superRefine((v, c) => {
    if (v.nominalGrantCount > v.nominalExileCount)
      c.addIssue({ code: "custom", message: "Grant count exceeds source capacity" });
  });
export const resourcePermissionGrantSchema = z
  .strictObject({
    schemaVersion: z.literal("ResourcePermissionGrant@1"),
    visibility: z.literal("internal"),
    permissionGrantId: sha,
    programHash: sha,
    sourcePhysicalId: text,
    grantedPhysicalIds: z.array(text),
    exiledPhysicalIds: z.array(text),
    createdTurn: count,
    permissionDeadline: z.enum([
      "current-turn-end",
      "next-controller-turn-end",
      "during-resolution",
    ]),
    permission: z.enum(["cast", "play"]),
    allowsLandPlay: z.boolean(),
    castingPayment: z.enum(["normal-cost", "without-mana-cost"]),
    manaSpendingPermission: z.enum(["ordinary", "any-color"]),
    sourceBeforeHash: sha,
    stateAfterHash: sha,
    rules: z.strictObject({
      version: text,
      sourceSha256: sha,
      selectedRulesHash: sha,
      ruleNumbers: z.array(text).min(1),
    }),
  })
  .superRefine((v, c) => {
    const { schemaVersion: _schema, visibility: _visibility, permissionGrantId, ...body } = v;
    if (permissionGrantId !== hash(body))
      c.addIssue({ code: "custom", message: "Permission grant content hash mismatch" });
    if (
      new Set(v.exiledPhysicalIds).size !== v.exiledPhysicalIds.length ||
      new Set(v.grantedPhysicalIds).size !== v.grantedPhysicalIds.length ||
      v.grantedPhysicalIds.some((id) => !v.exiledPhysicalIds.includes(id))
    )
      c.addIssue({
        code: "custom",
        message: "Permission membership does not match physical exile",
      });
  });

const manaPool = z.strictObject({ W: count, U: count, B: count, R: count, G: count, C: count });
export const resourcePermissionPhysicalStateSchema = z
  .strictObject({
    cards: z.array(z.strictObject({ physicalId: text, oracleId: text })),
    hand: z.array(text),
    library: z.array(text),
    battlefield: z.array(text),
    graveyard: z.array(text),
    exile: z.array(text),
    command: z.array(text),
    knownPhysicalIds: z.array(text),
    mana: manaPool,
    life: count.positive(),
    phase: z.enum(["main", "response"]),
    turn: count.positive(),
    landsPlayedThisTurn: z.number().int().min(0).max(1),
    permanents: z.record(
      text,
      z.strictObject({
        faceIndex: count,
        enteredTurn: count,
        controllerSinceTurn: count,
        tapped: z.boolean(),
      }),
    ),
    drawRule: z.enum(["multiplayer", "duel-starting-player"]),
  })
  .superRefine((state, context) => {
    const ids = state.cards.map((row) => row.physicalId),
      zones = [
        ...state.hand,
        ...state.library,
        ...state.battlefield,
        ...state.graveyard,
        ...state.exile,
        ...state.command,
      ];
    if (
      new Set(ids).size !== ids.length ||
      new Set(zones).size !== zones.length ||
      zones.length !== ids.length ||
      zones.some((id) => !ids.includes(id)) ||
      Object.keys(state.permanents).length !== state.battlefield.length ||
      state.battlefield.some((id) => !state.permanents[id]) ||
      new Set(state.knownPhysicalIds).size !== state.knownPhysicalIds.length ||
      state.knownPhysicalIds.some((id) => !ids.includes(id))
    )
      context.addIssue({
        code: "custom",
        message: "Permission frame physical population and zones disagree",
      });
  });
export const resourcePermissionSequenceSchema = z
  .strictObject({
    schemaVersion: z.enum(["ResourcePermissionSequence@1", "ResourcePermissionSequence@2"]),
    castingPaymentPolicyVersion: z.literal("PermissionCastingPaymentPolicy@1").optional(),
    permissionPaymentPolicyHash: sha.optional(),
    visibility: z.literal("internal"),
    scope: z.literal("closed-same-turn-resource-permission-sequence"),
    inputHash: sha,
    rules: z.strictObject({
      version: text,
      sourceSha256: sha,
      selectedRulesHash: sha,
      ruleNumbers: z.array(text).min(1),
    }),
    reason: text.nullable(),
    unsupported: z.boolean(),
    assumptions: z.array(text).min(1),
    transitions: z.array(
      z.strictObject({
        state: resourcePermissionPhysicalStateSchema,
        grant: resourcePermissionGrantSchema,
        usedPhysicalIds: z.array(text),
        permissionUseTrace: z.array(
          z.strictObject({
            step: count,
            kind: z.enum(["use-permitted", "activate-mana"]),
            physicalId: text,
            programHash: sha,
            stateBeforeHash: sha,
            stateAfterHash: sha,
          }),
        ),
      }),
    ),
  })
  .superRefine((value, context) => {
    if (
      (value.schemaVersion === "ResourcePermissionSequence@2") !==
        (value.castingPaymentPolicyVersion !== undefined) ||
      (value.schemaVersion === "ResourcePermissionSequence@2") !==
        (value.permissionPaymentPolicyHash !== undefined)
    )
      context.addIssue({
        code: "custom",
        message: "Permission payment version and policy binding disagree",
      });
    if (value.unsupported && value.transitions.length)
      context.addIssue({
        code: "custom",
        message: "Unsupported permission episode cannot publish partial transitions",
      });
    for (const frame of value.transitions) {
      const trace = frame.permissionUseTrace,
        used = trace.filter((row) => row.kind === "use-permitted").map((row) => row.physicalId);
      if (
        new Set(frame.usedPhysicalIds).size !== frame.usedPhysicalIds.length ||
        hash(used) !== hash(frame.usedPhysicalIds) ||
        frame.usedPhysicalIds.some(
          (id) => !frame.grant.grantedPhysicalIds.includes(id) || frame.state.exile.includes(id),
        ) ||
        frame.grant.grantedPhysicalIds.some(
          (id) => !frame.usedPhysicalIds.includes(id) && !frame.state.exile.includes(id),
        ) ||
        frame.state.turn !== frame.grant.createdTurn ||
        frame.state.turn < 1 ||
        trace.some(
          (step, index) =>
            step.step !== index ||
            step.stateBeforeHash !==
              (index ? trace[index - 1].stateAfterHash : frame.grant.stateAfterHash),
        ) ||
        (trace.length ? trace[trace.length - 1].stateAfterHash : frame.grant.stateAfterHash) !==
          hash(frame.state)
      )
        context.addIssue({
          code: "custom",
          message: "Permission sequence physical use or replay chain is inconsistent",
        });
    }
  });
