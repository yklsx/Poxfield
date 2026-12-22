import { createBoundManaExecutor, type ManaWindowState } from "./mana-window";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { projectResourceAccessModes } from "../../01-basic-analysis/roles/modes/resource-access-modes";
import { projectRoleModeConstraints, selectRoleModeBundle } from "../roles/role-mode-allocation";
import { executeBoundAccessSequence, type AccessWindowState } from "./access-window";
import {
  payWindowCosts,
  validateWindowCostExpressions,
  WINDOW_STATE_POLICY,
  PERMISSION_CASTING_PAYMENT_POLICY,
} from "../kernel/plan-window-state";
import {
  resourceAccessGrantProgramSchema,
  resourcePermissionGrantSchema,
  resourcePermissionSequenceSchema,
  resourcePermissionPhysicalStateSchema,
} from "./resource-permission-contracts";
import type { LazyPolicyModel, PolicyModelNode } from "../kernel/seeded-policy-evaluation";
import {
  resolveAndVerifyPinnedRules,
  type CompactArtifactReader,
  type PinnedRulesReference,
} from "@/modules/data-foundation/semantics/compact-rules-reference";
import { z } from "zod";
type Basic = Parameters<typeof executeBoundAccessSequence>[0];
type Ref = { oracleId: string; definitionId: string; locator: string };
export const RESOURCE_PERMISSION_GRANT_POLICY = Object.freeze({
  version: "ResourcePermissionGrantPolicy@1",
  scope: "one-selected-hand-spell-mode",
  source: "ordered-library",
  grant: "physical-exile-members",
  otherModes: "not-selected",
  shortLibrary: "do-as-much-as-possible",
  printedGrammar: "complete-linked-top-n-permission-clause",
  background: "supported-source-programs-only",
  maximumSequenceSteps: 32,
  maximumSequenceStates: WINDOW_STATE_POLICY.maximumFrames,
  maximumSequenceTransitions: WINDOW_STATE_POLICY.maximumPaymentTransitions,
  manaSourcePolicy: "BoundManaSourcePolicy@2",
});
class UnsupportedGrant extends Error {}
function unsupported(message: string): never {
  throw new UnsupportedGrant(message);
}
function permissionTerms(text: string) {
  const simple =
    /^You may (play|cast) (?:them|those cards|the exiled cards) this turn( without paying their mana costs)?\.$/i.exec(
      text,
    );
  const until =
    /^Until (?:the )?end of (your next turn|turn), you may (play|cast) (?:them|those cards|that (?:chosen )?card|the cards exiled this way)(?: from exile)?( without paying (?:its|their) mana costs)?(, and you may spend mana as though it were mana of any color to cast (?:it|them))?\.$/i.exec(
      text,
    );
  if (!simple && !until) return null;
  return {
    permission: (simple?.[1] ?? until![2]).toLowerCase(),
    permissionDeadline:
      simple || until![1] === "turn" ? "current-turn-end" : "next-controller-turn-end",
    castingPayment: (simple?.[2] ?? until?.[3]) ? "without-mana-cost" : "normal-cost",
    manaSpendingPermission: until?.[4] ? "any-color" : "ordinary",
  };
}
function printedProgramClause(text: string) {
  const body = text.trim().replace(/^•\s*(?:(?:[^.]+?)\s*—\s*)?/, "");
  const source =
    /^Exile the top (\d+|one|two|three|four|five|six|seven|eight|nine|ten) cards? of (your|target opponent['’]s) library\. (Choose one of them\. )?(.+)$/i.exec(
      body,
    );
  if (!source) return null;
  const terms = permissionTerms(source[4]);
  if (!terms) return null;
  const counts: Record<string, number> = {
    one: 1,
    two: 2,
    three: 3,
    four: 4,
    five: 5,
    six: 6,
    seven: 7,
    eight: 8,
    nine: 9,
    ten: 10,
  };
  const amount = counts[source[1].toLowerCase()] ?? Number(source[1]);
  return {
    ...terms,
    sourceOwner: source[2].toLowerCase() === "your" ? "you" : "target-opponent",
    nominalExileCount: amount,
    nominalGrantCount: source[3] ? 1 : amount,
  };
}
export function compileResourceAccessGrantProgram(basic: Basic, ref: Ref) {
  try {
    const sourceBasis = {
      cardFacts: basic.cardFacts.filter((card) => card.oracleId === ref.oracleId),
      intrinsicCapabilities: {
        cards: basic.intrinsicCapabilities.cards.filter((card) => card.oracleId === ref.oracleId),
      },
    };
    const modes = projectResourceAccessModes(sourceBasis),
      mode = modes.find(
        (row) =>
          row.oracleId === ref.oracleId &&
          row.definitionId === ref.definitionId &&
          row.locator === ref.locator,
      );
    if (!mode) throw new Error("Resource permission ability binding mismatch");
    if (
      mode.reasonCodes.length ||
      mode.nominalCardsExiled === null ||
      mode.nominalAccessibleCards === null ||
      mode.sourceLocators.length !== 1 ||
      mode.sourceZones.length !== 1 ||
      mode.sourceZones[0] !== "exile"
    )
      unsupported("A fixed linked exile source and permission capacity are required");
    const fact = basic.cardFacts.find((card) => card.oracleId === ref.oracleId)!;
    const face = fact.faces.find((face) => face.faceIndex === mode.faceIndex)!;
    const card = basic.intrinsicCapabilities.cards.find((card) => card.oracleId === ref.oracleId)!;
    if (
      face.oracleText &&
      hash(
        face.oracleText
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean),
      ) !==
        hash(
          [...face.abilityLines]
            .sort((a, b) => a.lineIndex - b.lineIndex)
            .map((line) => line.text.trim())
            .filter(Boolean),
        )
    )
      unsupported("Oracle text and bound ability-line coverage disagree");

    const ability = card.profile.abilities[Number(ref.locator.split("/")[2])];
    if (
      ability.kind !== "spell" ||
      !face.cardTypes.some((type) => type === "Instant" || type === "Sorcery") ||
      fact.faces.length !== 1
    )
      unsupported(
        "A single-face hand-cast spell is required; triggers and alternate faces need separate transitions",
      );
    if (
      !("queries" in ability) ||
      !("instructions" in ability) ||
      mode.costRefs.length ||
      mode.eventRefs.length
    )
      unsupported("Activation, trigger or additional source payments need additional transitions");
    if (!face.manaCost || !validateWindowCostExpressions([face.manaCost]).supported)
      unsupported("Printed source payment is absent or unsupported");
    const row = {
      oracleId: ref.oracleId,
      definitionId: ref.definitionId,
      locator: ref.locator,
      channel: "resource-access",
      evidenceIds: mode.evidenceIds,
      baseEffectiveness: 1,
    };
    const projection = projectRoleModeConstraints(sourceBasis),
      selection = selectRoleModeBundle(projection, [row], (selected) => selected.length);
    if (selection.receipt.unquantifiedUses.length || selection.contributions.length !== 1)
      unsupported("The chosen modal source cannot be proved legal");
    const groups = selection.receipt.groups.filter(
      (group) => group.oracleId === ref.oracleId && group.faceIndex === face.faceIndex,
    );
    const abilityLines = ability.origin.lineIndexes;
    const relevant = groups.filter((group) =>
      abilityLines.some((index) => group.optionLines.includes(index)),
    );
    if (relevant.length > 1 || relevant.some((group) => group.selectedOptionLines.length !== 1))
      unsupported("Composite or repeated mode selection needs a separate transition");
    const allowedLines = new Set(
      relevant.flatMap((group) => [
        ...group.optionLines,
        face.abilityLines.find((line) => line.evidence.evidenceId === group.headerEvidenceId)!
          .lineIndex,
      ]),
    );
    if (
      card.profile.abilities.some(
        (other) =>
          other !== ability &&
          other.origin.faceIndex === face.faceIndex &&
          other.origin.lineIndexes.some((index) => abilityLines.includes(index)),
      )
    )
      unsupported("Overlapping source abilities need complete clause coverage");
    if (
      card.profile.abilities.some(
        (other) =>
          other.origin.faceIndex === face.faceIndex &&
          other !== ability &&
          (!relevant.length || other.origin.lineIndexes.some((index) => !allowedLines.has(index))),
      )
    )
      unsupported("Other source abilities need additional transition coverage");
    for (const condition of ability.conditions) {
      const match =
        /^Applies if the (first|second|third) mode was chosen as this spell was cast\.$/.exec(
          condition.statement,
        );
      const ordinal = match ? ["first", "second", "third"].indexOf(match[1]) : -1;
      if (
        condition.kind !== "resolution" ||
        condition.queryKeys.length ||
        condition.quantityKeys.length ||
        ordinal < 0 ||
        relevant.length !== 1 ||
        abilityLines.length !== 1 ||
        relevant[0].optionLines[ordinal] !== abilityLines[0] ||
        !relevant[0].selectedOptionLines.includes(abilityLines[0])
      )
        unsupported("A source condition has not been established by the selected mode");
    }
    const sourceIndex = Number(mode.sourceLocators[0].split("/").at(-1));
    const producer = ability.instructions[sourceIndex];
    if (
      !("operation" in producer) ||
      producer.operation !== "move-zone" ||
      !("statement" in producer) ||
      !("queryKeys" in producer)
    )
      unsupported("Unsupported exile producer");
    const library = ability.queries.filter(
      (query) =>
        producer.queryKeys.includes(query.queryKey) &&
        query.kind === "objects" &&
        query.location.kind === "zone" &&
        query.location.zone === "library",
    );
    if (
      library.length !== 1 ||
      library[0].kind !== "objects" ||
      !["you", "target-opponent"].includes(library[0].perspective)
    )
      unsupported("Library owner is unresolved or multi-player");
    const sourceOwner = library[0].perspective as "you" | "target-opponent";
    if (
      !/^Exile the top (?:\d+|one|two|three|four|five|six|seven|eight|nine|ten) cards? of (?:your|target opponent['’]s) library\.$/.test(
        producer.statement,
      )
    )
      unsupported("Printed exile instruction contains an unsupported qualifier or effect");
    const permissionIndex = Number(ref.locator.split("/").at(-1));
    const choiceIndices = new Set(
      mode.selectionLocators.map((pointer) => Number(pointer.split("/").at(-1))),
    );
    if (
      ability.instructions.some(
        (_, index) =>
          index !== sourceIndex && index !== permissionIndex && !choiceIndices.has(index),
      )
    )
      unsupported("Selected mode contains an additional effect");
    if (mode.selectionLocators.length > 1)
      unsupported("Multiple resolution choices need a separate transition");
    const terms = permissionTerms(mode.permissionStatement);
    const line =
      abilityLines.length === 1
        ? face.abilityLines.find((line) => line.lineIndex === abilityLines[0])
        : null;
    const printed = line ? printedProgramClause(line.text) : null;
    if (!terms || !printed)
      unsupported(
        "Complete printed permission or semantic clause is outside the supported grammar",
      );
    if (
      terms.permission !== mode.permission ||
      terms.castingPayment !== mode.castingPayment ||
      printed.sourceOwner !== sourceOwner ||
      printed.nominalExileCount !== mode.nominalCardsExiled ||
      printed.nominalGrantCount !== mode.nominalAccessibleCards ||
      hash(terms) !==
        hash({
          permission: printed.permission,
          permissionDeadline: printed.permissionDeadline,
          castingPayment: printed.castingPayment,
          manaSpendingPermission: printed.manaSpendingPermission,
        })
    )
      unsupported(
        "Printed source, choice, timing or payment terms disagree with the bound semantic mode",
      );
    const { permissionDeadline, manaSpendingPermission } = terms;
    return {
      supported: true as const,
      program: resourceAccessGrantProgramSchema.parse({
        schemaVersion: "ResourceAccessGrantProgram@1",
        visibility: "internal",
        policyVersion: RESOURCE_PERMISSION_GRANT_POLICY.version,
        policyHash: hash(RESOURCE_PERMISSION_GRANT_POLICY),
        projectionPolicyHash: mode.policyHash,
        oracleId: mode.oracleId,
        faceIndex: mode.faceIndex,
        definitionId: mode.definitionId,
        locator: mode.locator,
        profileHash: mode.profileHash,
        semanticKey: mode.semanticKey,
        evidenceIds: mode.evidenceIds,
        sourceOwner,
        printedManaCost: face.manaCost,
        instant: face.cardTypes.includes("Instant"),
        nominalExileCount: mode.nominalCardsExiled,
        nominalGrantCount: mode.nominalAccessibleCards,
        permission: mode.permission,
        allowsLandPlay: mode.allowsLandPlay,
        castingPayment: mode.castingPayment,
        manaSpendingPermission,
        permissionDeadline,
        sourceModeReceipt: selection.receipt,
      }),
    };
  } catch (error) {
    if (error instanceof UnsupportedGrant)
      return { supported: false as const, reason: error.message };
    throw error;
  }
}
const contextSchema = z.strictObject({
  turn: z.number().int().positive().safe(),
  controllerTurn: z.boolean(),
  stackEmpty: z.boolean(),
  hasPriority: z.boolean(),
});
export function executeResourceAccessGrant(
  basic: Basic,
  state: AccessWindowState,
  ref: { physicalId: string; definitionId: string; locator: string },
  rawContext: unknown,
  choicePhysicalIds: string[] | null,
  rules: { reference: PinnedRulesReference; reader: CompactArtifactReader },
) {
  return executeResourceGrant(basic, state, ref, rawContext, choicePhysicalIds, rules, false);
}
export function executeResourceAccessGrantV2(
  basic: Basic,
  state: AccessWindowState,
  ref: { physicalId: string; definitionId: string; locator: string },
  rawContext: unknown,
  choicePhysicalIds: string[] | null,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
) {
  if (rules.sourcePolicy !== "BoundManaSourcePolicy@3")
    throw Error("Shared resource grants require explicit resource policy @3");
  return executeResourceGrant(basic, state, ref, rawContext, choicePhysicalIds, rules, true);
}
function executeResourceGrant(
  basic: Basic,
  state: AccessWindowState,
  ref: { physicalId: string; definitionId: string; locator: string },
  rawContext: unknown,
  choicePhysicalIds: string[] | null,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
  sharedResources: boolean,
) {
  executeBoundAccessSequence(basic, state, []);
  const context = contextSchema.parse(rawContext),
    resolved = resolveAndVerifyPinnedRules(rules.reference, rules.reader);
  const required = ["601.2", "608.2c", "609.3", "611.2a", "701.13a"];
  for (const rule of required)
    if (!resolved.allowedRuleSet.has(rule))
      throw new Error("Resource permission rule basis is incomplete: " + rule);
  const ruleBasis = {
    version: resolved.reference.version,
    sourceSha256: resolved.reference.sourceSha256,
    selectedRulesHash: resolved.reference.selectedRulesHash,
    ruleNumbers: required,
  };
  const physical = state.cards.find((card) => card.physicalId === ref.physicalId);
  if (!physical) throw new Error("Unknown physical resource permission source");
  const compiled = compileResourceAccessGrantProgram(basic, {
    oracleId: physical.oracleId,
    definitionId: ref.definitionId,
    locator: ref.locator,
  });
  const transitions: Array<{
    state: AccessWindowState;
    grant: z.infer<typeof resourcePermissionGrantSchema>;
  }> = [];
  const result = (reason: string | null, unsupported = false) => ({
    schemaVersion: sharedResources
      ? ("ResourceAccessGrantResolution@2" as const)
      : ("ResourceAccessGrantResolution@1" as const),
    ...(sharedResources ? { policyVersion: RESOURCE_PERMISSION_SHARED_GRANT_POLICY.version } : {}),
    visibility: "internal" as const,
    scope: "ordered-selected-source-spell-resolution" as const,
    transitions,
    reason,
    unsupported,
    rules: ruleBasis,
    assumptions: [
      "One supplied library order; no opposing actions, outside continuous/replacement effects or additional triggers.",
      "Only the selected printed mode resolves. Granted cards are not hand cards, cast spells, extra land drops or realized resource gain.",
    ],
  });
  if (!compiled.supported) return result(compiled.reason, true);
  const p = compiled.program;
  const sharedMana = sharedResources
    ? createBoundManaExecutor({ basic, ...rules, sourcePolicy: "BoundManaSourcePolicy@3" })
    : null;
  if (sharedMana) {
    if ((state as ManaWindowState).turn !== context.turn)
      throw Error("Shared grant controller turn mismatch");
    const closed = sharedMana.validateBattlefield(state as ManaWindowState);
    if (!closed.supported) return result(closed.reason, true);
  }
  if (state.battlefield.length) {
    const mana =
      sharedMana ??
      createBoundManaExecutor({ basic, ...rules, sourcePolicy: "BoundManaSourcePolicy@2" });
    if (!sharedResources)
      for (const id of state.battlefield) {
        const object = state.cards.find((card) => card.physicalId === id)!;
        const fact = basic.cardFacts.find((card) => card.oracleId === object.oracleId)!;
        if (
          fact.faces.length !== 1 ||
          !mana.compile({ oracleId: object.oracleId, faceIndex: 0 }).supported
        )
          return result(
            "An active battlefield ability requires additional casting or replacement-effect state",
            true,
          );
      }
    ruleBasis.ruleNumbers = [
      ...new Set([...ruleBasis.ruleNumbers, ...mana.rules.ruleNumbers]),
    ].sort();
  }
  if (p.sourceOwner !== "you")
    return result(
      "Opponent library and player identity require a separate physical source state",
      true,
    );
  if (!context.hasPriority || !state.hand.includes(ref.physicalId))
    return result("Source spell or casting priority is unavailable");
  if (!p.instant && (!context.controllerTurn || !context.stackEmpty || state.phase !== "main"))
    return result("Sorcery casting window is unavailable");
  const paid = payWindowCosts(
    {
      hand: {},
      battlefield: {},
      graveyard: {},
      command: {},
      tapped: {},
      mana: state.mana,
      life: state.life,
    },
    [p.printedManaCost],
  );
  if (!paid.length) return result("Printed source payment cannot be made");
  const exiled = state.library.slice(0, p.nominalExileCount),
    grantCount = Math.min(p.nominalGrantCount, exiled.length);
  for (const id of exiled) {
    const object = state.cards.find((card) => card.physicalId === id)!;
    const card = basic.intrinsicCapabilities.cards.find(
      (card) => card.oracleId === object.oracleId,
    )!;
    if (
      card.profile.abilities.some(
        (ability) =>
          ability.kind === "triggered" &&
          (ability.functionScope.kind !== "zones" ||
            ability.functionScope.zones.some((zone) => zone === "library" || zone === "exile")),
      )
    )
      return result(
        "An exiled object's zone-change trigger requires an additional transition",
        true,
      );
  }

  let members: string[];
  if (p.nominalGrantCount < p.nominalExileCount) {
    if (choicePhysicalIds === null) return result("A resolution choice must be supplied", true);
    if (
      choicePhysicalIds.length !== grantCount ||
      new Set(choicePhysicalIds).size !== choicePhysicalIds.length ||
      choicePhysicalIds.some((id) => !exiled.includes(id))
    )
      throw new Error("Resource grant choice is outside the physical exile set");
    members = [...choicePhysicalIds];
  } else {
    if (choicePhysicalIds !== null) throw new Error("Unbound resource permission choice");
    members = exiled;
  }
  for (const payment of paid) {
    const next = structuredClone(state);
    next.mana = payment.mana;
    next.life = payment.life;
    next.hand = next.hand.filter((id) => id !== ref.physicalId);
    next.graveyard.push(ref.physicalId);
    next.library = next.library.slice(exiled.length);
    next.exile.push(...exiled);
    next.knownPhysicalIds = [...new Set([...next.knownPhysicalIds, ref.physicalId, ...exiled])];
    executeBoundAccessSequence(basic, next, []);
    const body = {
      programHash: hash(p),
      sourcePhysicalId: ref.physicalId,
      grantedPhysicalIds: members,
      exiledPhysicalIds: exiled,
      createdTurn: context.turn,
      permissionDeadline: p.permissionDeadline,
      permission: p.permission,
      allowsLandPlay: p.allowsLandPlay,
      castingPayment: p.castingPayment,
      manaSpendingPermission: p.manaSpendingPermission,
      sourceBeforeHash: hash(state),
      stateAfterHash: hash(next),
      rules: ruleBasis,
    };
    const grant = resourcePermissionGrantSchema.parse({
      schemaVersion: "ResourcePermissionGrant@1",
      visibility: "internal",
      permissionGrantId: hash(body),
      ...body,
    });
    transitions.push({ state: next, grant });
  }
  return result(null);
}

const permissionActionSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("use-permitted"),
    physicalId: z.string().min(1),
    faceIndex: z.number().int().nonnegative().safe(),
  }),
  z.strictObject({
    kind: z.literal("activate-mana"),
    physicalId: z.string().min(1),
    modeId: z.string().min(1),
  }),
]);
const permissionSequenceSchema = z
  .array(permissionActionSchema)
  .max(RESOURCE_PERMISSION_GRANT_POLICY.maximumSequenceSteps);
/** Exact replay of a closed, same-turn permission episode. No arbitrary grant
 * DTO is accepted: every call resolves the source and reconstructs membership. */
type ResourceSequenceArguments = [
  basic: Basic,
  initial: ManaWindowState,
  ref: { physicalId: string; definitionId: string; locator: string },
  rawContext: unknown,
  choicePhysicalIds: string[] | null,
  rawActions: unknown,
  rules: { reference: PinnedRulesReference; reader: CompactArtifactReader },
];
export function executeResourcePermissionSequence(...args: ResourceSequenceArguments) {
  return executePermissionSequence(false, ...args);
}
export function executeResourcePermissionSequenceV2(...args: ResourceSequenceArguments) {
  return executePermissionSequence(true, ...args);
}
export const RESOURCE_PERMISSION_PAYMENT_SEQUENCE_POLICY = Object.freeze({
  version: "ResourcePermissionSequencePolicy@2",
  grantPolicy: RESOURCE_PERMISSION_GRANT_POLICY,
  castingPayment: PERMISSION_CASTING_PAYMENT_POLICY,
  manaSourcePolicy: "BoundManaSourcePolicy@3",
});
function executePermissionSequence(
  withCastingPayment: boolean,
  basic: Basic,
  initial: ManaWindowState,
  ref: { physicalId: string; definitionId: string; locator: string },
  rawContext: unknown,
  choicePhysicalIds: string[] | null,
  rawActions: unknown,
  rules: { reference: PinnedRulesReference; reader: CompactArtifactReader },
) {
  const actions = permissionSequenceSchema.parse(rawActions),
    context = contextSchema.parse(rawContext);
  const engine = createBoundManaExecutor({
    basic,
    ...rules,
    sourcePolicy: withCastingPayment ? "BoundManaSourcePolicy@3" : "BoundManaSourcePolicy@2",
  });
  engine.validateState(initial);
  if (initial.turn !== context.turn) throw new Error("Permission sequence turn identity mismatch");
  const source = initial.cards.find((card) => card.physicalId === ref.physicalId);
  if (!source) throw new Error("Unknown permission source");
  const compiled = compileResourceAccessGrantProgram(basic, {
    oracleId: source.oracleId,
    definitionId: ref.definitionId,
    locator: ref.locator,
  });
  type Frame = {
    state: ManaWindowState;
    grant: z.infer<typeof resourcePermissionGrantSchema>;
    usedPhysicalIds: string[];
    permissionUseTrace: Array<{
      step: number;
      kind: string;
      physicalId: string;
      programHash: string;
      stateBeforeHash: string;
      stateAfterHash: string;
    }>;
  };
  let transitions: Frame[] = [];
  const result = (reason: string | null, unsupported = false) =>
    resourcePermissionSequenceSchema.parse({
      schemaVersion: withCastingPayment
        ? ("ResourcePermissionSequence@2" as const)
        : ("ResourcePermissionSequence@1" as const),
      visibility: "internal" as const,
      ...(withCastingPayment
        ? {
            castingPaymentPolicyVersion: PERMISSION_CASTING_PAYMENT_POLICY.version,
            permissionPaymentPolicyHash: hash(RESOURCE_PERMISSION_PAYMENT_SEQUENCE_POLICY),
          }
        : {}),
      scope: "closed-same-turn-resource-permission-sequence" as const,
      transitions,
      reason,
      unsupported,
      inputHash: hash({
        facts: basic.cardFacts,
        capabilities: basic.intrinsicCapabilities,
        initial,
        ref,
        context,
        choicePhysicalIds,
        actions,
        policy: withCastingPayment
          ? RESOURCE_PERMISSION_PAYMENT_SEQUENCE_POLICY
          : RESOURCE_PERMISSION_GRANT_POLICY,
        rules: engine.rules,
      }),
      rules: {
        ...engine.rules,
        ruleNumbers: [
          ...new Set([
            ...engine.rules.ruleNumbers,
            "601.2",
            "608.2c",
            "609.3",
            "611.2a",
            "701.13a",
          ]),
        ].sort(),
      },
      assumptions: [
        "Source payment, physical exile, ordinary mana-source uses and one land play per turn share one state.",
        withCastingPayment
          ? "Same-turn source-bound casting permissions; activation costs remain ordinary. No opponent actions, outside effects or unmodeled automatic triggers."
          : "Same-turn ordinary-cost mana-source uses only; no opponent actions, outside continuous effects or unmodeled automatic triggers.",
        "This is an explicitly ordered conditional sequence, not an optimal policy, expected card gain or real-game win probability.",
      ],
    });
  if (!compiled.supported) return result(compiled.reason, true);
  const program = compiled.program;
  if (
    (!withCastingPayment &&
      (program.castingPayment !== "normal-cost" ||
        program.manaSpendingPermission !== "ordinary")) ||
    program.permissionDeadline === "during-resolution"
  )
    return result(
      "Alternative mana payment, spending permission or resolution-step casting requires a separate execution program",
      true,
    );
  if (!context.controllerTurn || !context.stackEmpty || initial.phase !== "main")
    return result("This timing window needs a separate permission execution program", true);
  if (!context.hasPriority) return result("Casting priority is unavailable");
  const established = executeResourceAccessGrant(
    basic,
    initial,
    ref,
    context,
    choicePhysicalIds,
    rules,
  );
  if (established.unsupported || !established.transitions.length)
    return result(established.reason, established.unsupported);
  let sequenceTransitions = 0;
  transitions = established.transitions.map((row) => ({
    state: row.state as ManaWindowState,
    grant: row.grant,
    usedPhysicalIds: [],
    permissionUseTrace: [],
  }));
  for (const [step, action] of actions.entries()) {
    const nextFrames = new Map<string, Frame>();
    for (const frame of transitions) {
      let resolutions: ReturnType<typeof engine.execute>, actionProgramHash: string;
      if (action.kind === "use-permitted") {
        if (
          frame.usedPhysicalIds.includes(action.physicalId) ||
          !frame.grant.grantedPhysicalIds.includes(action.physicalId) ||
          !frame.state.exile.includes(action.physicalId)
        )
          continue;
        const physical = frame.state.cards.find((card) => card.physicalId === action.physicalId)!;
        const fact = basic.cardFacts.find((card) => card.oracleId === physical.oracleId)!;
        const face = fact.faces.find((face) => face.faceIndex === action.faceIndex);
        if (!face) throw new Error("Unknown permitted face");
        if (face.cardTypes.includes("Land") && !program.allowsLandPlay) continue;
        if (
          face.supertypes.includes("Legendary") &&
          frame.state.battlefield.some((id) => {
            const object = frame.state.cards.find((card) => card.physicalId === id)!;
            const existing = basic.cardFacts
              .find((card) => card.oracleId === object.oracleId)!
              .faces.find((face) => face.faceIndex === frame.state.permanents[id].faceIndex)!;
            return existing.supertypes.includes("Legendary") && existing.name === face.name;
          })
        ) {
          transitions = [];
          return result(
            "A legendary name collision needs an explicit state-based choice before continuing",
            true,
          );
        }

        const profile = basic.intrinsicCapabilities.cards.find(
          (card) => card.oracleId === physical.oracleId,
        )!.profile;
        if (
          profile.abilities.some(
            (ability) =>
              ability.functionScope.kind === "zones" &&
              ability.functionScope.zones.some((zone) => zone === "exile" || zone === "library"),
          )
        ) {
          transitions = [];
          return result(
            "A permitted object's zone-specific ability needs additional execution coverage",
            true,
          );
        }
        const target = engine.compile({ oracleId: physical.oracleId, faceIndex: action.faceIndex });
        if (!target.supported) {
          transitions = [];
          return result(
            "A permitted spell's full resolution is unsupported: " + target.reason,
            true,
          );
        }
        actionProgramHash = hash(target.program);
        const ready = structuredClone(frame.state);
        ready.exile = ready.exile.filter((id) => id !== action.physicalId);
        ready.hand.push(action.physicalId);
        const useAction =
          target.program.sourceKind === "ritual"
            ? {
                kind: "cast-ritual" as const,
                physicalId: action.physicalId,
                faceIndex: action.faceIndex,
              }
            : {
                kind: "deploy" as const,
                physicalId: action.physicalId,
                faceIndex: action.faceIndex,
              };
        resolutions = withCastingPayment
          ? engine.executeWithCastingPermission(ready, useAction, {
              withoutManaCost: program.castingPayment === "without-mana-cost",
              spendAsAnyColor: program.manaSpendingPermission === "any-color",
            })
          : engine.execute(ready, useAction);
      } else {
        const object = frame.state.cards.find((card) => card.physicalId === action.physicalId),
          permanent = frame.state.permanents[action.physicalId];
        if (!object || !permanent) continue;
        const compiledAction = engine.compile({
          oracleId: object.oracleId,
          faceIndex: permanent.faceIndex,
        });
        if (!compiledAction.supported) {
          transitions = [];
          return result(compiledAction.reason, true);
        }
        actionProgramHash = hash(compiledAction.program);
        resolutions = engine.execute(frame.state, {
          kind: "activate",
          physicalId: action.physicalId,
          modeId: action.modeId,
        });
      }
      if (resolutions.unsupported) {
        transitions = [];
        return result(resolutions.reason, true);
      }
      for (const state of resolutions.transitions) {
        if (++sequenceTransitions > RESOURCE_PERMISSION_GRANT_POLICY.maximumSequenceTransitions)
          throw new Error("Resource permission transition budget exceeded; no partial result");
        const usedPhysicalIds =
          action.kind === "use-permitted"
            ? [...frame.usedPhysicalIds, action.physicalId]
            : [...frame.usedPhysicalIds];
        const next = {
          state,
          grant: frame.grant,
          usedPhysicalIds,
          permissionUseTrace: [
            ...frame.permissionUseTrace,
            {
              step,
              kind: action.kind,
              physicalId: action.physicalId,
              programHash: actionProgramHash,
              stateBeforeHash: hash(frame.state),
              stateAfterHash: hash(state),
            },
          ],
        };
        nextFrames.set(
          hash(
            withCastingPayment
              ? [state, usedPhysicalIds, next.grant.permissionGrantId, next.permissionUseTrace]
              : [state, usedPhysicalIds],
          ),
          next,
        );
        if (nextFrames.size > RESOURCE_PERMISSION_GRANT_POLICY.maximumSequenceStates)
          throw new Error("Resource permission sequence state budget exceeded; no partial result");
      }
    }
    transitions = [...nextFrames.values()];
    if (!transitions.length)
      return result("No legal joint permission sequence under the declared resources");
  }
  return result(null);
}

const policyCount = z.number().int().nonnegative().safe(),
  policyId = z.string().min(1);
const permissionPolicyV1InputSchema = z.strictObject({
  schemaVersion: z.literal("ResourcePermissionPolicyModel@1"),
  knownTopCount: policyCount,
  useOrder: z.array(policyId).max(100),
  events: z
    .array(
      z.strictObject({
        eventId: policyId,
        minimumPermissionUses: policyCount,
        slots: z
          .array(
            z.strictObject({
              zone: z.enum(["hand", "battlefield", "graveyard", "command"]),
              physicalIds: z.array(policyId).min(1),
            }),
          )
          .max(8),
        manaCosts: z.array(policyId).max(16),
      }),
    )
    .min(1)
    .max(8),
  objectiveEventIds: z.array(policyId).min(1).max(8),
  budget: z.strictObject({
    maximumNodes: policyCount.positive(),
    maximumReplayCalls: policyCount.positive(),
    maximumActions: policyCount
      .positive()
      .max(RESOURCE_PERMISSION_GRANT_POLICY.maximumSequenceSteps),
  }),
});
const permissionPolicyInputSchema = z.discriminatedUnion("schemaVersion", [
  permissionPolicyV1InputSchema,
  permissionPolicyV1InputSchema.extend({
    schemaVersion: z.literal("ResourcePermissionPolicyModel@2"),
    chanceEquivalence: z.literal("same-oracle-slot-and-priority-block@1"),
  }),
]);
export const RESOURCE_PERMISSION_OBSERVED_POLICY = Object.freeze({
  version: "ResourcePermissionObservedPolicy@1",
  information: "declared-composition-known-top-and-revealed-exile-only",
  sourcePayment: "greatest-life-then-total-mana-then-content-hash-before-reveal",
  choices: "static-use-order-first",
  uses: "first-legal-static-priority-before-positive-net-mana-activation",
  ties: "remaining-mana-then-life-then-content-hash",
  stopping: "no-selected-legal-action-or-declared-action-horizon",
  reward: "each-event-witnessed-in-one-real-state-along-one-trajectory",
  optimality: "not-claimed",
  sequence: RESOURCE_PERMISSION_PAYMENT_SEQUENCE_POLICY,
});
type PermissionPolicyWitness = {
  schemaVersion: "ResourcePermissionPolicyWitness@1";
  visibility: "internal";
  actionHorizonReached: boolean;
  actions: z.infer<typeof permissionSequenceSchema>;
  frame: z.infer<typeof resourcePermissionSequenceSchema>["transitions"][number];
};
export type ResourcePermissionPolicyKernel = LazyPolicyModel & {
  getWitness: (id: string) => PermissionPolicyWitness | null;
};
/** A bounded conditional episode, not an opening-hand/whole-deck probability.
 * Hidden order is sampled without replacement before its public exile reveal.
 * Neither the source payment nor action policy can inspect a future chance node.
 * Immutable, content-addressed expansions may be shared across complete trials. */
export function createResourcePermissionPolicyKernelFactory(
  basic: Basic,
  rawInitial: ManaWindowState,
  ref: ResourceSequenceArguments[2],
  rawContext: unknown,
  rawSelection: unknown,
  rules: ResourceSequenceArguments[6],
): () => ResourcePermissionPolicyKernel {
  basic = structuredClone(basic);
  ref = structuredClone(ref);
  rules = { reader: rules.reader, reference: structuredClone(rules.reference) };
  const selection = permissionPolicyInputSchema.parse(rawSelection),
    initial = resourcePermissionPhysicalStateSchema.parse(rawInitial),
    context = contextSchema.parse(rawContext);
  const engine = createBoundManaExecutor({
    basic,
    ...rules,
    sourcePolicy: "BoundManaSourcePolicy@3",
  });
  engine.validateState(initial);
  if (
    initial.turn !== context.turn ||
    !context.controllerTurn ||
    !context.stackEmpty ||
    !context.hasPriority ||
    initial.phase !== "main"
  )
    throw new Error("Permission policy requires a current own main-phase casting window");
  if (selection.knownTopCount > initial.library.length)
    throw new Error("Known top exceeds the physical library");
  const physical = new Map(initial.cards.map((card) => [card.physicalId, card.oracleId]));
  function unique(ids: string[], label: string) {
    if (new Set(ids).size !== ids.length) throw new Error("Duplicate " + label);
  }
  unique(selection.useOrder, "permission use priorities");
  unique(
    selection.events.map((row) => row.eventId),
    "permission events",
  );
  unique(selection.objectiveEventIds, "permission objectives");
  if (
    selection.useOrder.some((id) => !physical.has(id)) ||
    selection.objectiveEventIds.some((id) => !selection.events.some((row) => row.eventId === id))
  )
    throw new Error("Unbound permission priority or objective");
  for (const event of selection.events) {
    if (!validateWindowCostExpressions(event.manaCosts).supported)
      throw new Error("Unsupported permission event payment");
    for (const slot of event.slots) {
      unique(slot.physicalIds, "event slot members");
      if (slot.physicalIds.some((id) => !physical.has(id)))
        throw new Error("Unbound permission event member");
    }
  }
  const sourceOracle = physical.get(ref.physicalId);
  if (!sourceOracle) throw new Error("Unknown permission source");
  const compiled = compileResourceAccessGrantProgram(basic, { oracleId: sourceOracle, ...ref });
  if (!compiled.supported) throw new Error("Unsupported permission source: " + compiled.reason);
  const program = compiled.program;
  if (program.sourceOwner !== "you" || program.permissionDeadline === "during-resolution")
    throw new Error("Unsupported permission policy source owner or resolution timing");
  const known = initial.library.slice(0, selection.knownTopCount);
  initial.library = [...known, ...initial.library.slice(selection.knownTopCount).sort()];
  for (const id of selection.useOrder) {
    const result = engine.compile({ oracleId: physical.get(id)!, faceIndex: 0 });
    if (!result.supported) throw new Error("Unsupported declared permitted use: " + result.reason);
  }
  const totalMana = (state: Pick<ManaWindowState, "mana">) =>
    Object.values(state.mana).reduce((a, b) => a + b, 0);
  const sourcePayments = payWindowCosts(
    {
      hand: {},
      battlefield: {},
      graveyard: {},
      command: {},
      tapped: {},
      mana: initial.mana,
      life: initial.life,
    },
    [program.printedManaCost],
  ).sort(
    (a, b) => b.life - a.life || totalMana(b) - totalMana(a) || hash(a).localeCompare(hash(b)),
  );
  const sourcePayment = sourcePayments[0] ?? null;
  const modelHash = hash({
      version:
        selection.schemaVersion === "ResourcePermissionPolicyModel@2"
          ? "ResourcePermissionPolicyKernel@2"
          : "ResourcePermissionPolicyKernel@1",
      basic,
      initial,
      ref,
      context,
      selection,
      program,
      sourcePayment,
      rules: engine.rules,
    }),
    policyHash = hash(RESOURCE_PERMISSION_OBSERVED_POLICY);
  const memberBase = (id: string) =>
    hash({
      oracleId: physical.get(id),
      slots: selection.events.flatMap((event) =>
        event.slots.map((slot) => slot.physicalIds.includes(id)),
      ),
    });
  const priorityBlocks = new Map<string, number>();
  let block = 0,
    previousBase: string | null = null;
  for (const id of selection.useOrder) {
    const base = memberBase(id);
    if (base !== previousBase) block++;
    priorityBlocks.set(id, block);
    previousBase = base;
  }
  const chanceClass = (id: string) =>
    hash({ base: memberBase(id), priorityBlock: priorityBlocks.get(id) ?? null });
  const nodes = new Map<string, () => PolicyModelNode>(),
    complete = new Map<string, PolicyModelNode>(),
    choices = new Map<string, string>();
  const witnesses = new Map<string, PermissionPolicyWitness>();
  const replayCache = new Map<string, ReturnType<typeof executeResourcePermissionSequenceV2>>();
  let replayCalls = 0;
  type Actions = z.infer<typeof permissionSequenceSchema>;
  function replay(top: string[], actions: Actions) {
    const key = hash([top, actions]),
      prior = replayCache.get(key);
    if (prior) return prior;
    if (++replayCalls > selection.budget.maximumReplayCalls)
      throw new Error("Permission policy replay budget exceeded; no partial estimate");
    const state = structuredClone(initial);
    state.library = [...top, ...initial.library.filter((id) => !top.includes(id))];
    const useRank = (id: string) => {
      const index = selection.useOrder.indexOf(id);
      return index < 0 ? Number.MAX_SAFE_INTEGER : index;
    };
    const members = top
      .slice()
      .sort((a, b) => useRank(a) - useRank(b) || a.localeCompare(b))
      .slice(0, Math.min(program.nominalGrantCount, top.length));
    const output = executeResourcePermissionSequenceV2(
      basic,
      state,
      ref,
      context,
      program.nominalGrantCount < program.nominalExileCount ? members : null,
      actions,
      rules,
    );
    if (output.unsupported)
      throw new Error("Unsupported permission policy transition: " + output.reason);
    replayCache.set(key, output);
    return output;
  }
  function intern(key: unknown, build: (id: string) => PolicyModelNode) {
    const id = "permission-state:" + hash(key);
    if (!nodes.has(id)) {
      if (nodes.size >= selection.budget.maximumNodes)
        throw new Error("Permission policy node budget exceeded; no partial estimate");
      nodes.set(id, () => build(id));
    }
    return id;
  }
  function getNode(id: string): PolicyModelNode {
    const prior = complete.get(id);
    if (prior) return prior;
    const pending = nodes.get(id);
    if (!pending) throw new Error("Unknown permission policy state");
    const node = pending();
    complete.set(id, node);
    return node;
  }
  function terminal(witnessed: string[]) {
    return intern(["terminal", [...witnessed].sort()], (id) => ({
      id,
      kind: "terminal",
      achievedRouteIds: [...witnessed].sort(),
    }));
  }
  function witnessedEvents(state: ManaWindowState, used: number) {
    return selection.events
      .filter((event) => {
        if (used < event.minimumPermissionUses) return false;
        const assigned = new Map<string, number>();
        function match(index: number, seen: Set<string>): boolean {
          for (const id of event.slots[index].physicalIds) {
            if (seen.has(id) || !state[event.slots[index].zone].includes(id)) continue;
            seen.add(id);
            const previous = assigned.get(id);
            if (previous === undefined || match(previous, seen)) {
              assigned.set(id, index);
              return true;
            }
          }
          return false;
        }
        return (
          event.slots.every((_, index) => match(index, new Set())) &&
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
            event.manaCosts,
          ).length > 0
        );
      })
      .map((row) => row.eventId);
  }
  function decide(
    top: string[],
    actions: Actions,
    witnessed: string[],
    frame: ReturnType<typeof replay>["transitions"][number],
  ): string {
    const seen = [
      ...new Set([...witnessed, ...witnessedEvents(frame.state, frame.usedPhysicalIds.length)]),
    ].sort();
    return intern(
      ["decision", top, actions, seen, hash(frame.state), hash(frame.permissionUseTrace)],
      (id) => {
        witnesses.set(id, {
          schemaVersion: "ResourcePermissionPolicyWitness@1",
          visibility: "internal",
          actions,
          frame,
          actionHorizonReached: actions.length === selection.budget.maximumActions,
        });
        const stop = { actionId: "stop", target: terminal(seen) };
        if (actions.length === selection.budget.maximumActions) {
          choices.set(id, stop.actionId);
          return { id, kind: "decision", actions: [stop] };
        }
        const candidates: Array<{
          actionId: string;
          target: string;
          rank: number;
          mana: number;
          life: number;
        }> = [];
        const uses: Actions = selection.useOrder
          .filter(
            (id) => frame.grant.grantedPhysicalIds.includes(id) && frame.state.exile.includes(id),
          )
          .map((physicalId) => ({ kind: "use-permitted" as const, physicalId, faceIndex: 0 }));
        const activations: Actions = frame.state.battlefield.flatMap((physicalId) => {
          const result = engine.compile({
            oracleId: physical.get(physicalId)!,
            faceIndex: frame.state.permanents[physicalId].faceIndex,
          });
          if (!result.supported)
            throw new Error("Unsupported policy battlefield program: " + result.reason);
          return result.program.modes.map((mode) => ({
            kind: "activate-mana" as const,
            physicalId,
            modeId: mode.modeId,
          }));
        });
        for (const action of [...uses, ...activations]) {
          const nextActions = [...actions, action],
            resolution = replay(top, nextActions);
          for (const next of resolution.transitions) {
            if (
              hash(next.grant) !== hash(frame.grant) ||
              hash(next.permissionUseTrace.slice(0, frame.permissionUseTrace.length)) !==
                hash(frame.permissionUseTrace) ||
              (action.kind === "activate-mana" && totalMana(next.state) <= totalMana(frame.state))
            )
              continue;
            const rank =
              action.kind === "use-permitted"
                ? selection.useOrder.indexOf(action.physicalId)
                : selection.useOrder.length;
            const actionId = hash({ action, state: hash(next.state) });
            candidates.push({
              actionId,
              target: decide(top, nextActions, seen, next),
              rank,
              mana: totalMana(next.state),
              life: next.state.life,
            });
          }
        }
        candidates.sort(
          (a, b) =>
            a.rank - b.rank ||
            b.mana - a.mana ||
            b.life - a.life ||
            a.actionId.localeCompare(b.actionId),
        );
        choices.set(id, candidates[0]?.actionId ?? stop.actionId);
        return {
          id,
          kind: "decision",
          actions: [stop, ...candidates.map(({ actionId, target }) => ({ actionId, target }))],
        };
      },
    );
  }
  const exileCount = Math.min(program.nominalExileCount, initial.library.length);
  function reveal(top: string[]): string {
    if (top.length === exileCount) {
      const resolution = replay(top, []),
        frame =
          sourcePayment &&
          resolution.transitions.find(
            (row) =>
              hash([row.state.mana, row.state.life]) ===
              hash([sourcePayment.mana, sourcePayment.life]),
          );
      return frame ? decide(top, [], [], frame) : terminal([]);
    }
    return intern(["reveal", top], (id) => {
      const remaining = initial.library.filter((id) => !top.includes(id));
      if (selection.schemaVersion === "ResourcePermissionPolicyModel@1")
        return {
          id,
          kind: "chance",
          outcomes: remaining.map((physicalId) => ({
            weight: 1,
            target: revealLazy([...top, physicalId]),
          })),
        };
      const groups = new Map<string, string[]>();
      for (const physicalId of remaining) {
        const key = chanceClass(physicalId),
          group = groups.get(key) ?? [];
        group.push(physicalId);
        groups.set(key, group);
      }
      const priority = (id: string) => {
        const index = selection.useOrder.indexOf(id);
        return index < 0 ? Number.MAX_SAFE_INTEGER : index;
      };
      return {
        id,
        kind: "chance",
        outcomes: [...groups.values()].map((group) => {
          group.sort((a, b) => priority(a) - priority(b) || a.localeCompare(b));
          return { weight: group.length, target: revealLazy([...top, group[0]]) };
        }),
      };
    });
  }
  function revealLazy(top: string[]): string {
    return intern(["pending-reveal", top], (id) => ({
      id,
      kind: "decision",
      actions: [{ actionId: "observe", target: reveal(top) }],
    }));
  }
  const root =
    sourcePayment && initial.hand.includes(ref.physicalId)
      ? reveal(known.slice(0, exileCount))
      : terminal([]);
  return () => ({
    modelHash,
    policyHash,
    root,
    getNode,
    getWitness: (id) => {
      getNode(id);
      return structuredClone(witnesses.get(id) ?? null);
    },
    selectAction: (id, actions) => {
      getNode(id);
      const chosen = choices.get(id) ?? (actions.length === 1 ? actions[0].actionId : null);
      if (!chosen || !actions.some((action) => action.actionId === chosen))
        throw new Error("Unbound permission observed policy action");
      return chosen;
    },
  });
}

export const RESOURCE_PERMISSION_SHARED_GRANT_POLICY = Object.freeze({
  ...RESOURCE_PERMISSION_GRANT_POLICY,
  version: "ResourcePermissionGrantPolicy@2",
  manaSourcePolicy: "BoundManaSourcePolicy@3",
  background: "same-bound-lifecycle-and-dynamic-entry-receipts-as-resource-execution",
});
