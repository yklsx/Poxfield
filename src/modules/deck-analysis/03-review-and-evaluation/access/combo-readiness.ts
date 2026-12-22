import {
  BOUND_DYNAMIC_TUTOR_EXECUTION_POLICY,
  validateDynamicTutorState,
  getDynamicTutorCharacteristics,
  type DynamicTutorState,
} from "./dynamic-tutor";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { createSemanticArtifactHash as sourceHash } from "@/lib/workflow/semantic-cache";
import { validateComboSourceProcedure } from "@/lib/analysis-v2/combo-source-procedure";
import { comboCandidateV3Schema } from "../../02-advanced-analysis/combos/combo-v2";
import type { AdvancedAnalysisHandoffV4 } from "../../02-advanced-analysis/workflow-v2";
import type { BasicAnalysisHandoffV9 } from "../../01-basic-analysis/basic-v2";
import type { FinalLedgerV2 } from "../contracts";
import { payWindowCosts, validateWindowCostExpressions } from "../kernel/plan-window-state";
import { validatePhysicalAccessState } from "./access-window";
import type { ManaWindowState } from "./mana-window";
import {
  comboReadinessProgramSchema,
  type ComboReadinessProgram,
} from "./combo-readiness-contracts";

export const COMBO_READINESS_POLICY = Object.freeze({
  version: "ComboReadinessPolicy@1",
  sourceSchemaSha256: "231273dc43b683e210454fd678d1fc75cedc9e5dfc0859b27dd879596eaea00c",
});
export type ComboReadinessInput = {
  basic: Pick<BasicAnalysisHandoffV9, "cardFacts"> & {
    snapshot: Pick<BasicAnalysisHandoffV9["snapshot"], "contentHash">;
  };
  candidate: AdvancedAnalysisHandoffV4["knownCombos"]["retrieval"]["candidates"][number];
  route: AdvancedAnalysisHandoffV4["knownCombos"]["routeGroups"]["routes"][number];
  ledger: Pick<FinalLedgerV2, "snapshotHash" | "ledgerHash" | "comboStatuses">;
};
const zoneNames = {
  H: "hand",
  B: "battlefield",
  C: "command",
  E: "exile",
  G: "graveyard",
  L: "library",
} as const;
type Zone = (typeof zoneNames)[keyof typeof zoneNames];
const same = (a: unknown, b: unknown) => hash(a) === hash(b);
function fail(message: string): never {
  throw new Error("Combo readiness binding: " + message);
}

function statePredicates(
  raw: string,
): ComboReadinessProgram["slots"][number]["zoneStates"][number]["predicates"] | null {
  const text = raw.trim().replace(/\.$/, "").toLowerCase();
  if (!text) return [];
  const parts = text.split(/\s+and\s+|,\s*/);
  const result: NonNullable<ReturnType<typeof statePredicates>> = [];
  for (const part of parts) {
    if (part === "untapped") result.push({ kind: "untapped" });
    else if (part === "tapped") result.push({ kind: "tapped" });
    else if (["without summoning sickness", "does not have summoning sickness"].includes(part))
      result.push({ kind: "ready-to-tap" });
    else return null;
  }
  return result;
}
function conditionPredicate(raw: string): ComboReadinessProgram["conditions"][number]["predicate"] {
  const text = raw.trim().replace(/\.$/, "").toLowerCase();
  if (!text) return { kind: "none" };
  if (
    text === "no two cards in library share a name" ||
    text === "no two cards in your library share a name"
  )
    return { kind: "library-names-unique" };
  const number = (word: string) => {
    const words = [
      "zero",
      "one",
      "two",
      "three",
      "four",
      "five",
      "six",
      "seven",
      "eight",
      "nine",
      "ten",
    ];
    return /^\d+$/.test(word) && Number.isSafeInteger(Number(word))
      ? Number(word)
      : words.indexOf(word);
  };
  const count =
    /^you control at least (\d+|zero|one|two|three|four|five|six|seven|eight|nine|ten) (creatures?|artifacts?|enchantments?|lands?|permanents?)$/.exec(
      text,
    );
  if (count)
    return {
      kind: "battlefield-count",
      cardType:
        count[2] === "permanents" || count[2] === "permanent"
          ? "Permanent"
          : count[2][0].toUpperCase() + count[2].slice(1).replace(/s$/, ""),
      minimum: number(count[1]),
    };
  const life = /^your life total is at least (\d+)$/.exec(text);
  if (life && Number.isSafeInteger(Number(life[1])))
    return { kind: "life-at-least", minimum: Number(life[1]) };
  return null;
}

/** Compile the ORIGINAL requirements and statement evidence, without generating
 * rules conclusions, inferred setup costs, or a replacement combo description. */
export function compileComboReadiness(input: ComboReadinessInput): ComboReadinessProgram {
  const candidate = comboCandidateV3Schema.parse(input.candidate),
    procedure = validateComboSourceProcedure(candidate.sourceProcedure);
  const facts = new Map(input.basic.cardFacts.map((fact) => [fact.oracleId, fact]));
  const snapshotHash = input.basic.snapshot.contentHash;
  if (facts.size !== input.basic.cardFacts.length) fail("duplicate fact identities");
  if (snapshotHash !== candidate.deckSnapshotHash || snapshotHash !== input.ledger.snapshotHash)
    fail("snapshot mismatch");
  if (procedure.provenance.apiSchemaSha256 !== COMBO_READINESS_POLICY.sourceSchemaSha256)
    fail("unrecognized versioned source API schema");
  if (
    candidate.sourceRecordId !== procedure.recordId ||
    candidate.evidence.sourceId !== candidate.sourceId ||
    candidate.evidence.sourceEvidenceHash !== procedure.sourceEvidenceHash ||
    candidate.evidence.locator !== procedure.provenance.responsePointer
  )
    fail("source procedure/provenance mismatch");
  const expectedId =
    "combo-candidate:" +
    sourceHash({
      deckSnapshotHash: candidate.deckSnapshotHash,
      sourceContentHash: candidate.sourceContentHash,
      sourceRecordId: procedure.recordId,
      procedureContentHash: procedure.contentHash,
      componentOracleIds: candidate.components.map((component) => component.oracleId),
      templateBindings: candidate.templateBindings,
    });
  if (expectedId !== candidate.candidateId) fail("candidate identity hash mismatch");
  if (
    !input.route.candidateIds.includes(candidate.candidateId) ||
    new Set(input.route.candidateIds).size !== input.route.candidateIds.length
  )
    fail("route does not bind this source candidate");
  const statuses = input.ledger.comboStatuses.filter(
    (status) => status.candidateId === candidate.candidateId,
  );
  if (statuses.length !== 1 || statuses[0].routeId !== input.route.routeId)
    fail("ledger candidate/route decision is missing or conflicting");
  const status = statuses[0];
  if (!same([...status.components].sort(), [...input.route.components].sort()))
    fail("ledger components differ from route");
  if (
    candidate.components.length !== procedure.uses.length ||
    new Set(candidate.components.map((component) => component.oracleId)).size !==
      candidate.components.length ||
    !same(
      [...candidate.components.map((component) => component.oracleId)].sort(),
      [...input.route.components].sort(),
    )
  )
    fail("source/core route component mismatch");
  const slots: ComboReadinessProgram["slots"] = [],
    reasons: string[] = [];
  const append = (
    field:
      | (typeof procedure.uses)[number]
      | (typeof procedure.requires & { status: "present" })["value"][number],
    identity: {
      kind: "card" | "template";
      oracleIds: string[];
      sourceLocator: string;
      face: ComboReadinessProgram["slots"][number]["face"];
    },
  ) => {
    if (
      new Set(identity.oracleIds).size !== identity.oracleIds.length ||
      !identity.oracleIds.length ||
      identity.oracleIds.some((id) => !facts.has(id))
    )
      fail("unbound slot Oracle pool");
    const codes = field.zoneLocations.status === "present" ? field.zoneLocations.value : null;
    const zones: Zone[] = [];
    if (codes === null) reasons.push("missing-zone-locations");
    else if (
      !codes.length ||
      new Set(codes).size !== codes.length ||
      codes.some((code) => !(code in zoneNames))
    )
      reasons.push("unsupported-zone-locations");
    if (codes)
      for (const code of codes)
        if (code in zoneNames) zones.push(zoneNames[code as keyof typeof zoneNames]);
    const commanderRequired =
      field.mustBeCommander.status === "present" ? field.mustBeCommander.value : null;
    if (commanderRequired === null) reasons.push("missing-commander-requirement");
    if (identity.face.kind === "missing") reasons.push("missing-used-face");
    const quantity = identity.oracleIds.reduce((sum, id) => {
      const fact = facts.get(id)!;
      if (!Number.isSafeInteger(fact.quantity) || fact.quantity < 1)
        fail("invalid physical copy quantity");
      if (commanderRequired && fact.zone !== "command")
        fail("required commander is not an actual commander");
      return sum + fact.quantity;
    }, 0);
    if (quantity < field.quantity) fail("insufficient physical copies for source quantity");
    const zoneStates: ComboReadinessProgram["slots"][number]["zoneStates"] = zones.map((zone) => {
      // The API has no hand/command state field. These are not defaulted copies
      // of a missing battlefield or library premise.
      if (zone === "hand" || zone === "command")
        return {
          zone,
          status: "known",
          originalValue: null,
          sourceLocator: identity.sourceLocator + "/zoneLocations",
          predicates: [],
        };
      const key = (zone + "CardState") as
        "battlefieldCardState" | "graveyardCardState" | "exileCardState" | "libraryCardState";
      const state = field[key];
      if (state.status === "missing") {
        reasons.push("missing-" + zone + "-card-state");
        return {
          zone,
          status: "missing",
          originalValue: null,
          sourceLocator: identity.sourceLocator + "/" + key,
          predicates: [],
        };
      }
      const parsed = statePredicates(state.value);
      // Tap/readiness predicates only describe a battlefield object.
      const known = parsed !== null && (zone === "battlefield" || !parsed.length);
      if (!known) reasons.push("unparsed-" + zone + "-card-state");
      return {
        zone,
        status: known ? "known" : "unparsed",
        originalValue: state.value,
        sourceLocator: identity.sourceLocator + "/" + key,
        predicates: known ? parsed! : [],
      };
    });
    slots.push({
      ...identity,
      slotId: identity.kind + ":" + hash(identity.sourceLocator),
      quantity: field.quantity,
      oracleIds: [...identity.oracleIds].sort(),
      zones,
      sourceZoneCodes: codes,
      commanderRequired,
      zoneStates,
    });
  };
  for (const [index, use] of procedure.uses.entries()) {
    const component = candidate.components[index],
      fact = facts.get(component.oracleId);
    if (
      !fact ||
      component.sourceName !== use.name ||
      component.name !== fact.name ||
      component.requiredQuantity !== use.quantity ||
      !same(component.sourceZoneLocations, use.zoneLocations) ||
      !same(component.sourceMustBeCommander, use.mustBeCommander) ||
      !same(component.sourceUsedFace, use.usedFace) ||
      (use.oracleId.status === "present" && use.oracleId.value !== component.oracleId)
    )
      fail("source use binding mismatch");
    if (
      use.oracleId.status === "missing" &&
      fact.name !== use.name &&
      fact.faces.find((face) => face.faceIndex === 0)?.name !== use.name
    )
      fail("unbound source name");
    const face: ComboReadinessProgram["slots"][number]["face"] =
      use.usedFace.status === "missing"
        ? { kind: "missing" }
        : use.usedFace.value === null
          ? { kind: "whole-card" }
          : { kind: "specific", faceIndex: use.usedFace.value - 1 };
    if (
      face.kind === "specific" &&
      !fact.faces.some((cardFace) => cardFace.faceIndex === face.faceIndex)
    )
      fail("specified source face is absent");
    append(use, {
      kind: "card",
      oracleIds: [component.oracleId],
      sourceLocator: "/uses/" + index,
      face,
    });
  }
  if (procedure.requires.status === "missing") reasons.push("missing-source-template-requirements");
  else {
    if (procedure.requires.value.length !== candidate.templateBindings.length)
      fail("template requirement coverage mismatch");
    for (const [index, requirement] of procedure.requires.value.entries()) {
      const bindings = candidate.templateBindings.filter(
          (binding) => binding.templateId === requirement.templateId,
        ),
        binding = bindings[0];
      if (
        bindings.length !== 1 ||
        binding.templateName !== requirement.name ||
        binding.requiredQuantity !== requirement.quantity ||
        binding.bindingStatus !== "matched" ||
        binding.matchedOracleIds.some((id) => !input.route.templateOracleIds.includes(id))
      )
        fail("template source/pool binding mismatch");
      if (binding.unrecognizedPredicates?.length) reasons.push("unrecognized-template-predicate");
      append(requirement, {
        kind: "template",
        oracleIds: binding.matchedOracleIds,
        sourceLocator: "/requires/value/" + index,
        face: { kind: "whole-card" },
      });
    }
  }
  // A matched pool is not permission to borrow the same copy twice.
  const copies = [...facts.values()].flatMap((fact) =>
    Array.from({ length: fact.quantity }, (_, index) => ({
      id: fact.oracleId + ":" + index,
      oracleId: fact.oracleId,
    })),
  );
  const demands = slots.flatMap((slot) => Array.from({ length: slot.quantity }, () => slot));
  if (demands.length > copies.length)
    fail("source quantities exceed the distinct physical population");
  const owned = new Map<string, number>();
  function augment(index: number, seen: Set<string>): boolean {
    for (const copy of copies) {
      if (seen.has(copy.id) || !demands[index].oracleIds.includes(copy.oracleId)) continue;
      seen.add(copy.id);
      const prior = owned.get(copy.id);
      if (prior === undefined || augment(prior, seen)) {
        owned.set(copy.id, index);
        return true;
      }
    }
    return false;
  }
  if (!demands.every((_, index) => augment(index, new Set())))
    fail("shared template pools lack distinct physical copies");
  let startupPayment: ComboReadinessProgram["startupPayment"];
  if (procedure.manaNeeded.status === "missing") {
    reasons.push("missing-startup-payment");
    startupPayment = {
      status: "missing",
      sourceLocator: "/manaNeeded",
      originalValue: null,
      expression: null,
      isZero: null,
    };
  } else {
    const originalValue = procedure.manaNeeded.value,
      expression = originalValue === "" ? "{0}" : originalValue;
    const supported = validateWindowCostExpressions([expression]).supported;
    if (!supported) reasons.push("unsupported-startup-payment");
    startupPayment = {
      status: supported ? "known" : "unsupported",
      sourceLocator: "/manaNeeded/value",
      originalValue,
      expression: supported ? expression : null,
      isZero: supported ? /^\{0\}$/.test(expression) : null,
    };
  }
  const conditions: ComboReadinessProgram["conditions"] = [];
  for (const key of ["easyPrerequisites", "notablePrerequisites"] as const) {
    const field = procedure[key];
    if (field.status === "missing") {
      reasons.push("missing-source-prerequisite-field");
      conditions.push({
        sourceLocator: "/" + key,
        originalValue: "",
        status: "missing",
        predicate: null,
      });
      continue;
    }
    const lines = field.value.split(/\r?\n/);
    for (const [line, originalValue] of lines.entries()) {
      const predicate = conditionPredicate(originalValue);
      if (!predicate) reasons.push("unparsed-source-prerequisite");
      conditions.push({
        sourceLocator: "/" + key + "/value#line:" + (line + 1),
        originalValue,
        status: predicate ? "parsed" : "unparsed",
        predicate,
      });
    }
  }
  const steps =
    procedure.description.status === "present"
      ? procedure.description.value.split(/\r?\n/).flatMap((statement, index) =>
          statement.trim()
            ? [
                {
                  statement,
                  statementHash: hash(statement),
                  sourceLocator: "/description/value#line:" + (index + 1),
                },
              ]
            : [],
        )
      : [];
  if (!steps.length) reasons.push("missing-source-step-evidence");
  const body = {
    schemaVersion: "ComboReadinessProgram@1" as const,
    visibility: "internal" as const,
    policyVersion: COMBO_READINESS_POLICY.version,
    snapshotHash,
    ledgerHash: input.ledger.ledgerHash,
    candidateId: candidate.candidateId,
    routeId: input.route.routeId,
    sourceContentHash: candidate.sourceContentHash,
    rulesVerdict: status.finalVerdict,
    sourceProcedure: procedure,
    slots,
    startupPayment,
    conditions,
    steps,
    reasonCodes: [...new Set(reasons)].sort(),
  };
  return comboReadinessProgramSchema.parse({ ...body, programHash: hash(body) });
}

/** The first executable domain is a literal hand-start frame. Other regions and
 * attributes stay in the program; they are never rewritten to hand access. */
export function compileHandReadinessEvent(
  input: ComboReadinessInput,
  program: ComboReadinessProgram,
) {
  const expected = compileComboReadiness(input);
  if (!same(program, expected)) fail("program is not bound to the current input");
  if (program.rulesVerdict !== "accepted")
    return {
      status: "not-accepted" as const,
      reasonCodes: ["candidate-not-accepted"],
      event: null,
    };
  const reasons = [...program.reasonCodes];
  if (program.slots.some((slot) => slot.zones.length !== 1 || slot.zones[0] !== "hand"))
    reasons.push("starting-zone-transitions-not-modeled");
  if (
    program.slots.some(
      (slot) =>
        slot.commanderRequired ||
        slot.oracleIds.some(
          (id) => input.basic.cardFacts.find((fact) => fact.oracleId === id)!.zone === "command",
        ),
    )
  ) {
    reasons.push("commander-starting-frame-not-modeled");
  }
  for (const condition of program.conditions) {
    if (condition.status !== "parsed" || !condition.predicate) continue;
    if (condition.predicate.kind === "none") continue;
    if (condition.predicate.kind === "library-names-unique") {
      const names = input.basic.cardFacts
        .filter((fact) => fact.zone !== "command")
        .flatMap((fact) =>
          Array.from(
            { length: fact.quantity },
            () => fact.faces.find((face) => face.faceIndex === 0)?.name ?? fact.name,
          ),
        );
      // A subset/reordering of singleton physical cards preserves uniqueness.
      // A repeated name needs a live library predicate, not a deck-wide false.
      if (new Set(names).size !== names.length)
        reasons.push("library-name-prerequisite-needs-dynamic-state");
    } else reasons.push("source-prerequisite-needs-state-predicate");
  }
  const slots = program.slots.flatMap((slot) =>
    Array.from({ length: slot.quantity }, (_, index) => ({
      slotId: slot.slotId + ":" + index,
      zone: "hand" as const,
      oracleIds: slot.oracleIds,
    })),
  );
  if (slots.length > 8) throw new Error("Combo readiness slot budget exceeded");
  if (reasons.length)
    return {
      status: "unsupported" as const,
      reasonCodes: [...new Set(reasons)].sort(),
      event: null,
    };
  return {
    status: "supported" as const,
    reasonCodes: [],
    event: {
      eventId: "ready:" + program.candidateId,
      slots,
      manaCosts: [program.startupPayment.expression!],
      programHash: program.programHash,
    },
  };
}

export const COMBO_STARTING_FRAME_POLICY = Object.freeze({
  version: "ComboStartingFramePolicy@1",
  scope: "source-bound-reached-starting-frame-not-route-execution",
  matching: "distinct-physical-copies-across-source-zone-alternatives",
  startup: "pay-once-from-current-mana-and-life",
  statePredicates:
    "printed-current-face-types-controller-timing-tap-life-and-current-library-names",
  externalEffects: "not-modeled",
  maximumSlots: 8,
  rules: ["302.6", "601.2h"],
});
export const COMBO_REMAINING_FRAME_POLICY = Object.freeze({
  ...COMBO_STARTING_FRAME_POLICY,
  version: "ComboRemainingFramePolicy@1",
  scope: "post-payment-source-components-and-conditions-not-route-execution",
  startup: "already-paid-by-the-bound-response-executor",
});
/** Inspect an actually reached state, without relocating a source or replacing
 * its setup cost with MV. The caller still has to reach this state legally. */
export function createComboStartingFrameExecutor(
  rawInput: ComboReadinessInput,
  rawProgram: ComboReadinessProgram,
  options?: {
    dynamicTutorPolicy?: "BoundDynamicTutorExecutionPolicy@1";
    sourceBasic?: Parameters<typeof validateDynamicTutorState>[0];
    equipment?: { bindingHash: string; hasteFor: (state: ManaWindowState, id: string) => boolean };
  },
) {
  if (
    options?.dynamicTutorPolicy !== undefined &&
    options.dynamicTutorPolicy !== BOUND_DYNAMIC_TUTOR_EXECUTION_POLICY.version
  )
    throw Error("Invalid dynamic starting-frame policy");
  const dynamic = options?.dynamicTutorPolicy === BOUND_DYNAMIC_TUTOR_EXECUTION_POLICY.version;
  const input = structuredClone(rawInput),
    expected = compileComboReadiness(input);
  const dynamicBasic = options?.sourceBasic ? structuredClone(options.sourceBasic) : null;
  if (dynamic && !dynamicBasic) throw Error("Dynamic starting frame lacks source facts");
  if (dynamicBasic && !same(dynamicBasic.cardFacts, input.basic.cardFacts))
    fail("Dynamic starting-frame source facts mismatch");
  if (!same(rawProgram, expected)) fail("starting-frame program is not bound to the current input");
  const program = structuredClone(expected),
    facts = new Map(input.basic.cardFacts.map((fact) => [fact.oracleId, fact]));
  const demands = program.slots.flatMap((slot) =>
    Array.from({ length: slot.quantity }, (_, index) => ({ slot, index })),
  );
  if (demands.length > COMBO_STARTING_FRAME_POLICY.maximumSlots)
    throw new Error("Combo starting-frame slot budget exceeded");
  function resolve(initial: ManaWindowState, payStartup: boolean) {
    if (
      ("physicalProtectionCounters" in initial ||
        "physicalProtectionHexproofUntilTurn" in initial ||
        "protectionAttachments" in initial ||
        "protectionPreparationHistory" in initial) &&
      !options?.equipment
    )
      throw Error("Equipment state requires explicit starting-frame binding");
    if (dynamic) validateDynamicTutorState(dynamicBasic!, initial as DynamicTutorState);
    else if ("tutorContinuousEffects" in initial || "dynamicEntryReceipts" in initial)
      throw Error("Dynamic state requires an explicit dynamic starting-frame method");
    const { cards } = validatePhysicalAccessState(input.basic, initial);
    if (
      !Number.isSafeInteger(initial.turn) ||
      initial.turn < 1 ||
      initial.battlefield.length !== Object.keys(initial.permanents).length ||
      Object.keys(initial.permanents).some((id) => !initial.battlefield.includes(id))
    )
      throw new Error("Invalid combo starting-frame permanent state");
    for (const id of initial.command)
      if (facts.get(cards.get(id)!)!.zone !== "command")
        throw new Error("Invalid command-zone physical identity");
    for (const id of initial.battlefield) {
      const row = initial.permanents[id],
        fact = facts.get(cards.get(id)!)!,
        face = fact.faces.find((face) => face.faceIndex === row?.faceIndex);
      if (
        !face ||
        !face.cardTypes.some((type) =>
          ["Artifact", "Creature", "Enchantment", "Land", "Planeswalker", "Battle"].includes(type),
        ) ||
        typeof row.tapped !== "boolean" ||
        !Number.isSafeInteger(row.enteredTurn) ||
        !Number.isSafeInteger(row.controllerSinceTurn) ||
        row.enteredTurn < 1 ||
        row.enteredTurn > row.controllerSinceTurn ||
        row.controllerSinceTurn > initial.turn
      )
        throw new Error("Invalid combo starting-frame face or controller timing");
    }
    type Binding = { slotId: string; copyIndex: number; physicalId: string; zone: Zone };
    const selectedPolicy = payStartup ? COMBO_STARTING_FRAME_POLICY : COMBO_REMAINING_FRAME_POLICY;
    const bindings: Binding[] = [],
      body = {
        schemaVersion: "ComboStartingFrameResolution@1" as const,
        visibility: "internal" as const,
        policyVersion: selectedPolicy.version,
        scope: selectedPolicy.scope,
        programHash: program.programHash,
        ...(options?.equipment
          ? { equipmentProtectionBindingHash: options.equipment.bindingHash }
          : {}),
        ...(dynamic ? { dynamicTutorPolicy: BOUND_DYNAMIC_TUTOR_EXECUTION_POLICY.version } : {}),
        inputHash: hash({
          state: initial,
          programHash: program.programHash,
          policy: selectedPolicy,
          ...(options?.equipment
            ? { equipmentProtectionBindingHash: options.equipment.bindingHash }
            : {}),
          ...(dynamic ? { dynamicTutorPolicy: BOUND_DYNAMIC_TUTOR_EXECUTION_POLICY } : {}),
        }),
      };
    const finish = (
      status: "ready" | "not-ready" | "unsupported" | "not-accepted",
      reasonCodes: string[],
      transitions: Array<{ state: ManaWindowState; bindings: Binding[] }> = [],
    ) => ({
      ...body,
      status,
      reasonCodes: [...new Set(reasonCodes)].sort(),
      transitions,
      assumptions: [
        "This checks only a supplied reached starting frame and its remaining startup payment, not the legality or probability of reaching it or the later route.",
        dynamic
          ? "Current face types and native haste use bound facts; only bound dynamic tutor effects additionally grant temporary haste. Animation, copies and other external effects remain outside this method."
          : "Current face types and native haste use bound card facts; animation, copies and external continuous effects require a separate state model.",
      ],
    });
    if (program.rulesVerdict !== "accepted")
      return finish("not-accepted", ["candidate-not-accepted"]);
    if (
      program.reasonCodes.length ||
      program.startupPayment.status !== "known" ||
      program.startupPayment.expression === null
    )
      return finish(
        "unsupported",
        program.reasonCodes.length ? program.reasonCodes : ["missing-startup-payment"],
      );
    for (const condition of program.conditions) {
      const predicate = condition.predicate;
      if (!predicate || condition.status !== "parsed")
        return finish("unsupported", ["unparsed-source-prerequisite"]);
      if (predicate.kind === "none") continue;
      if (predicate.kind === "life-at-least") {
        if (initial.life < predicate.minimum)
          return finish("not-ready", ["life-prerequisite-not-met"]);
      } else if (predicate.kind === "library-names-unique") {
        const names = initial.library.map((id) => {
          const fact = facts.get(cards.get(id)!)!;
          return fact.faces.find((face) => face.faceIndex === 0)?.name ?? fact.name;
        });
        if (new Set(names).size !== names.length)
          return finish("not-ready", ["current-library-names-not-unique"]);
      } else if (predicate.kind === "battlefield-count") {
        const count = initial.battlefield.filter(
          (id) =>
            predicate.cardType === "Permanent" ||
            facts
              .get(cards.get(id)!)!
              .faces.find((face) => face.faceIndex === initial.permanents[id].faceIndex)!
              .cardTypes.includes(predicate.cardType),
        ).length;
        if (count < predicate.minimum)
          return finish("not-ready", ["battlefield-count-prerequisite-not-met"]);
      }
    }
    const eligible = demands.map(({ slot }) =>
      slot.zones.flatMap((zone) =>
        initial[zone]
          .filter((id) => {
            const fact = facts.get(cards.get(id)!)!;
            if (
              !slot.oracleIds.includes(fact.oracleId) ||
              (slot.commanderRequired && fact.zone !== "command")
            )
              return false;
            const state = slot.zoneStates.find((state) => state.zone === zone);
            if (!state || state.status !== "known") return false;
            if (zone !== "battlefield") return state.predicates.length === 0;
            const permanent = initial.permanents[id];
            if (slot.face.kind === "specific" && slot.face.faceIndex !== permanent.faceIndex)
              return false;
            return state.predicates.every((predicate) =>
              predicate.kind === "untapped"
                ? !permanent.tapped
                : predicate.kind === "tapped"
                  ? permanent.tapped
                  : !fact.faces
                      .find((face) => face.faceIndex === permanent.faceIndex)!
                      .cardTypes.includes("Creature") ||
                    fact.keywords.includes("Haste") ||
                    Boolean(options?.equipment?.hasteFor(initial, id)) ||
                    Boolean(
                      dynamic &&
                      getDynamicTutorCharacteristics(
                        dynamicBasic!,
                        initial as DynamicTutorState,
                        id,
                      ).haste,
                    ) ||
                    permanent.controllerSinceTurn < initial.turn,
            );
          })
          .map((physicalId) => ({ physicalId, zone })),
      ),
    );
    const owned = new Map<string, number>(),
      chosen = new Map<number, { physicalId: string; zone: Zone }>();
    function augment(index: number, seen: Set<string>): boolean {
      for (const candidate of eligible[index]) {
        if (seen.has(candidate.physicalId)) continue;
        seen.add(candidate.physicalId);
        const previous = owned.get(candidate.physicalId);
        if (previous === undefined || augment(previous, seen)) {
          owned.set(candidate.physicalId, index);
          chosen.set(index, candidate);
          return true;
        }
      }
      return false;
    }
    if (!demands.every((_, index) => augment(index, new Set())))
      return finish("not-ready", ["distinct-source-slot-state-not-met"]);
    for (const [index, { slot }] of demands.entries()) {
      const match = chosen.get(index)!;
      bindings.push({ slotId: slot.slotId, copyIndex: demands[index].index, ...match });
    }
    const transitions = payStartup
      ? payWindowCosts(
          {
            hand: {},
            battlefield: {},
            graveyard: {},
            command: {},
            tapped: {},
            mana: initial.mana,
            life: initial.life,
          },
          [program.startupPayment.expression],
        ).map((paid) => ({
          state: { ...structuredClone(initial), mana: paid.mana, life: paid.life },
          bindings: structuredClone(bindings),
        }))
      : [{ state: structuredClone(initial), bindings: structuredClone(bindings) }];
    return finish(
      transitions.length ? "ready" : "not-ready",
      transitions.length ? [] : ["remaining-startup-payment-not-met"],
      transitions,
    );
  }
  return {
    programHash: program.programHash,
    policyHash: hash(
      dynamic
        ? { base: COMBO_STARTING_FRAME_POLICY, dynamic: BOUND_DYNAMIC_TUTOR_EXECUTION_POLICY }
        : COMBO_STARTING_FRAME_POLICY,
    ),
    inspectionPolicyHash: hash(
      dynamic
        ? { base: COMBO_REMAINING_FRAME_POLICY, dynamic: BOUND_DYNAMIC_TUTOR_EXECUTION_POLICY }
        : COMBO_REMAINING_FRAME_POLICY,
    ),
    startupPaymentHash: hash([program.startupPayment.expression]),
    execute: (initial: ManaWindowState) => resolve(initial, true),
    inspect: (initial: ManaWindowState) => resolve(initial, false),
  };
}
export function executeComboStartingFrame(
  input: ComboReadinessInput,
  program: ComboReadinessProgram,
  state: ManaWindowState,
) {
  return createComboStartingFrameExecutor(input, program).execute(state);
}
