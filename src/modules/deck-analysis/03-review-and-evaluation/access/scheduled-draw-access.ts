import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { bindAccessSource, validatePhysicalAccessState } from "./access-window";
import { payWindowCosts, validateWindowCostExpressions } from "../kernel/plan-window-state";
import type { ManaWindowState } from "./mana-window";
import {
  compileBoundPerCardDrawProgram,
  resolveBoundPerCardDrawChoice,
  type BoundPerCardDrawProgram,
  type PerCardDrawChoice,
} from "../../01-basic-analysis/roles/draw/draw-choice-reference";
import { v16AbilitySchema } from "@/modules/data-foundation/semantics/rule-declarations-v16";
type Basic = Parameters<typeof bindAccessSource>[0];
type Ref = { oracleId: string; definitionId: string };
type UseRef = { physicalId: string; definitionId: string };
export type ScheduledDrawStage = "upkeep" | "draw-step" | "first-main";
export const BOUND_SCHEDULED_DRAW_POLICY = Object.freeze({
  version: "BoundScheduledDrawPolicy@1",
  scope: "declared-ordinary-own-upkeep-draw-first-main-with-no-intervening-optional-casts",
  deployment: "hand-cast-fixed-printed-cost-once-before-next-ordinary-own-stage",
  information: "actual-known-draws-before-life-or-return-choice",
  modal: "one-explicit-draw-mode-declared-when-trigger-is-put-on-stack",
  otherModes: "source-bound-retained-uncredited",
  interference: "no-outside-actions-or-replacements-or-extra-stages",
  rules: [
    "500.4",
    "503.1",
    "504.1",
    "505.1",
    "603.3b",
    "603.3c",
    "608.2c",
    "608.2d",
    "700.2a",
    "700.2d",
    "704.4",
    "704.5a",
    "704.5b",
    "119.3",
    "119.4",
    "121.2",
  ],
});
export type BoundScheduledDrawProgram = {
  schemaVersion: "BoundScheduledDrawProgram@1";
  policyVersion: typeof BOUND_SCHEDULED_DRAW_POLICY.version;
  programHash: string;
  sourceHash: string;
  source: Ref & { faceIndex: number; profileHash: string };
  printedManaCost: string;
  creature: false;
  haste: false;
  legendary: boolean;
  name: string;
  stage: ScheduledDrawStage;
  kind: "fixed" | "per-card";
  instructions: Array<{
    operation: "draw" | "lose-life";
    count: number;
    locator: string;
    evidenceIds: string[];
  }>;
  perCardProgram: BoundPerCardDrawProgram | null;
  modal: {
    selectedLabel: string;
    uncreditedLabels: string[];
    declarationTime: "when-trigger-is-put-on-stack";
    selectedInstructionLocators: string[];
    uncreditedInstructionLocators: string[];
  } | null;
  evidenceIds: string[];
};
type ScheduledReceipt = {
  schemaVersion: "BoundScheduledDrawReceipt@1";
  physicalId: string;
  definitionId: string;
  programHash: string;
  turn: number;
  stage: ScheduledDrawStage;
  nextInstruction: number;
  failedMandatoryDraw: boolean;
  receiptHash: string;
};
export type ScheduledDrawState = ManaWindowState & {
  scheduledDrawHistory?: string[];
  scheduledHistoryTurn?: number;
  scheduledFiredTurn?: number;
  scheduledFiredEvents?: string[];
  scheduledDrawReceipt?: ScheduledReceipt;
};
class UnsupportedScheduledDraw extends Error {}
function need(condition: unknown, message: string): asserts condition {
  if (!condition) throw new UnsupportedScheduledDraw(message);
}
const words: Record<string, number> = {
  a: 1,
  an: 1,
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
const amount = (s: string) => (/^\d+$/.test(s) ? Number(s) : words[s.toLowerCase()]);
export function compileBoundScheduledDrawProgram(
  basic: Basic,
  ref: Ref,
): { supported: true; program: BoundScheduledDrawProgram } | { supported: false; reason: string } {
  const bound = bindAccessSource(basic, ref),
    { card, fact, source } = bound,
    face = source.face;
  try {
    need(
      fact.faces.length === 1 &&
        face.faceIndex === 0 &&
        face.cardTypes.length > 0 &&
        face.cardTypes.every((t) => ["Artifact", "Enchantment", "Kindred"].includes(t)) &&
        !face.subtypes.includes("Aura") &&
        !face.supertypes.includes("World") &&
        fact.zone !== "command",
      "Scheduled source requires a supported ordinary hand-cast noncreature permanent",
    );
    need(
      face.manaCost && validateWindowCostExpressions([face.manaCost]).supported,
      "Scheduled source needs fixed printed deployment payment",
    );
    need(
      card.profile.abilities.length === 1 &&
        source.ability.kind === "triggered" &&
        card.profile.unmodeledLines.length === 0 &&
        (!("ruleProcedures" in card.profile) || card.profile.ruleProcedures.length === 0),
      "Additional source abilities or rule procedures need separate lifecycle support",
    );
    const parsed = v16AbilitySchema.safeParse(source.ability);
    need(
      parsed.success && parsed.data.kind === "triggered",
      "Scheduled source requires complete triggered declarations",
    );
    const a = parsed.data;
    const lines = a.origin.lineIndexes.map((index) => {
      const line = face.abilityLines.find((l) => l.lineIndex === index);
      if (!line || line.evidence.sourceId !== fact.oracleId || line.evidence.excerpt !== line.text)
        throw Error("Scheduled source evidence binding mismatch");
      return line;
    });
    need(
      lines.length === face.abilityLines.length &&
        a.functionScope.kind === "zones" &&
        a.functionScope.zones.length === 1 &&
        a.functionScope.zones[0] === "battlefield" &&
        a.limit.kind === "none-stated",
      "Scheduled source does not cover the complete battlefield face",
    );
    need(
      a.events.length === 1 &&
        a.events[0].kind === "step-begins" &&
        a.queries.some(
          (q) =>
            a.events[0].queryKeys.includes(q.queryKey) &&
            q.kind === "players" &&
            q.players === "you",
        ),
      "Scheduled source is not one bound own ordinary stage",
    );
    const text = face.oracleText ?? "";
    need(
      face.abilityLines.map((l) => l.text).join("\n") === text,
      "Complete printed scheduled face is detached from its lines",
    );
    const event = a.events[0].statement,
      stage: ScheduledDrawStage | null =
        /\byour upkeep\b/i.test(event) && /^At the beginning of your upkeep,/i.test(text)
          ? "upkeep"
          : /\byour draw step\b/i.test(event) && /^At the beginning of your draw step,/i.test(text)
            ? "draw-step"
            : /\byour (?:first main|precombat main) phase\b/i.test(event) &&
                /^At the beginning of your (?:first main|precombat main) phase,/i.test(text)
              ? "first-main"
              : null;
    need(stage, "Scheduled event differs from its complete printed source");
    const proof = bound.bind("/abilities/0"),
      evidenceIds = [...new Set(lines.map((l) => l.evidence.evidenceId))],
      constant = (keys: string[]) => {
        const q = a.quantities.filter((q) => keys.includes(q.quantityKey));
        return q.length === 1 &&
          q[0].kind === "constant" &&
          Number.isSafeInteger(q[0].value) &&
          q[0].value >= 0
          ? q[0].value
          : null;
      };
    const perCard = compileBoundPerCardDrawProgram(basic, ref);
    let perCardProgram: BoundPerCardDrawProgram | null = null,
      modal: BoundScheduledDrawProgram["modal"] = null,
      instructions: BoundScheduledDrawProgram["instructions"] = [],
      printedCounts: number[] = [];
    if (perCard.supported) {
      need(stage === "draw-step", "Per-card draw source has a different stage");
      perCardProgram = perCard.program;
    } else {
      let selected = a.instructions.map((instruction, index) => ({ instruction, index }));
      if (stage === "first-main") {
        need(
          /^At the beginning of your (?:first main|precombat main) phase, choose one or more\s*[—–-]\s*\n/i.test(
            text,
          ) &&
            a.conditions.length === 1 &&
            a.conditions[0].kind === "resolution" &&
            /^Modes are chosen when this triggered ability is put on the stack\b/i.test(
              a.conditions[0].statement,
            ),
          "First-main source needs a complete ordinary modal header",
        );
        const options = lines.slice(1).map((l) => {
            const m = /^•\s*([^—]+?)\s*—\s*(.+)$/.exec(l.text);
            need(m, "Unbound scheduled modal option");
            return { label: m[1].trim(), text: m[2], evidenceId: l.evidence.evidenceId };
          }),
          draws = selected.filter(({ instruction }) => instruction.operation === "draw");
        need(
          options.length > 1 &&
            draws.length === 1 &&
            a.instructions.some(
              (i) => i.operation === "choice" && /choose one or more/i.test(i.statement),
            ),
          "Scheduled modal choices are incomplete",
        );
        const label = /^([^:]+?) mode:\s*/i.exec(draws[0].instruction.statement)?.[1];
        need(
          label && options.some((o) => o.label === label),
          "Scheduled draw mode lacks a printed label",
        );
        const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
          prefix = new RegExp("^" + escaped + " mode:\\s*", "i");
        selected = selected.filter(({ instruction }) => prefix.test(instruction.statement));
        const option = options.find((o) => o.label === label)!;
        const printed = /^Draw (a|an|one|two|three|\d+) cards?\. You lose (\d+) life\.$/i.exec(
          option.text,
        );
        need(printed, "Scheduled selected mode has extra or conditional benefits");
        printedCounts = [amount(printed[1]), amount(printed[2])];
        modal = {
          selectedLabel: label,
          uncreditedLabels: options.filter((o) => o.label !== label).map((o) => o.label),
          declarationTime: "when-trigger-is-put-on-stack",
          selectedInstructionLocators: selected.map((r) => "/abilities/0/instructions/" + r.index),
          uncreditedInstructionLocators: a.instructions.flatMap((_, index) =>
            selected.some((r) => r.index === index) ? [] : ["/abilities/0/instructions/" + index],
          ),
        };
        selected = selected.map((row) => ({
          ...row,
          instruction: {
            ...row.instruction,
            statement: row.instruction.statement.replace(prefix, ""),
          },
        }));
      } else {
        const printed =
          /^At the beginning of your upkeep, you draw (a|an|one|two|three|\d+) cards? and (?:you )?lose (\d+) life\.$/i.exec(
            text,
          );
        need(
          stage === "upkeep" && a.conditions.length === 0 && printed,
          "Fixed scheduled source has an optional branch or extra effect",
        );
        printedCounts = [amount(printed[1]), amount(printed[2])];
      }
      need(
        selected.length === 2 &&
          selected[0].instruction.operation === "draw" &&
          selected[1].instruction.operation === "lose-life",
        "Fixed scheduled draw and loss must follow their printed order",
      );
      for (const { instruction, index } of selected) {
        const count = constant(instruction.quantityKeys),
          queries = a.queries.filter((q) => instruction.queryKeys.includes(q.queryKey));
        need(
          count !== null &&
            queries.length === 1 &&
            queries[0].kind === "players" &&
            queries[0].players === "you",
          "Scheduled amount or beneficiary needs extra state",
        );
        const match =
          instruction.operation === "draw"
            ? /^(?:You )?Draw (\d+|\w+) cards?\.$/i.exec(instruction.statement)
            : /^(?:You )?Lose (\d+) life\.$/i.exec(instruction.statement);
        need(
          match && amount(match[1]) === count && printedCounts[instructions.length] === count,
          "Scheduled instruction amount differs from its bound operation or printed source",
        );
        instructions.push({
          operation: instruction.operation as "draw" | "lose-life",
          count,
          locator: "/abilities/0/instructions/" + index,
          evidenceIds: modal ? [optionsEvidence(lines, modal.selectedLabel)] : proof.evidenceIds,
        });
      }
    }
    const body: Omit<BoundScheduledDrawProgram, "programHash"> = {
      schemaVersion: "BoundScheduledDrawProgram@1",
      policyVersion: BOUND_SCHEDULED_DRAW_POLICY.version,
      sourceHash: hash({
        fact,
        profileHash: card.profileHash,
        semanticKey: card.semanticKey,
        policy: BOUND_SCHEDULED_DRAW_POLICY,
      }),
      source: { ...ref, faceIndex: face.faceIndex, profileHash: card.profileHash },
      printedManaCost: face.manaCost,
      creature: false,
      haste: false,
      legendary: face.supertypes.includes("Legendary"),
      name: face.name,
      stage,
      kind: perCardProgram ? "per-card" : "fixed",
      instructions,
      perCardProgram,
      modal,
      evidenceIds,
    };
    return { supported: true, program: { ...body, programHash: hash(body) } };
  } catch (error) {
    if (error instanceof UnsupportedScheduledDraw)
      return { supported: false, reason: error.message };
    throw error;
  }
}
function optionsEvidence(
  lines: Array<{ text: string; evidence: { evidenceId: string } }>,
  label: string,
) {
  const line = lines.find((l) => l.text.startsWith("• " + label + " —"));
  if (!line) throw Error("Scheduled option evidence missing");
  return line.evidence.evidenceId;
}
function physical(basic: Basic, state: ScheduledDrawState) {
  if (!Number.isSafeInteger(state.life)) throw Error("Invalid scheduled life state");
  validatePhysicalAccessState(basic, state.life > 0 ? state : { ...state, life: 1 });
  if (
    !Number.isSafeInteger(state.turn) ||
    state.turn < 1 ||
    Object.keys(state.permanents).length !== state.battlefield.length ||
    state.battlefield.some((id) => !state.permanents[id])
  )
    throw Error("Invalid scheduled permanent lifecycle");
}
export function createBoundScheduledDrawExecutor(raw: Basic, refs: readonly Ref[]) {
  const basic = structuredClone(raw),
    programs = new Map<string, BoundScheduledDrawProgram>();
  for (const ref of refs) {
    const compiled = compileBoundScheduledDrawProgram(basic, ref);
    if (!compiled.supported) throw Error("Unsupported scheduled draw source: " + compiled.reason);
    const key = JSON.stringify([ref.oracleId, ref.definitionId]);
    if (programs.has(key)) throw Error("Duplicate scheduled source binding");
    programs.set(key, compiled.program);
  }
  function program(state: ScheduledDrawState, ref: UseRef) {
    const card = state.cards.find((c) => c.physicalId === ref.physicalId),
      p = card && programs.get(JSON.stringify([card.oracleId, ref.definitionId]));
    if (!p) throw Error("Unknown physical scheduled source");
    return p;
  }
  function history(state: ScheduledDrawState) {
    if (state.scheduledHistoryTurn !== state.turn) {
      state.scheduledDrawHistory = [];
      state.scheduledHistoryTurn = state.turn;
    }
    state.scheduledDrawHistory ??= [];
    if (
      new Set(state.scheduledDrawHistory).size !== state.scheduledDrawHistory.length ||
      state.scheduledDrawHistory.some((id) => !state.cards.some((c) => c.physicalId === id))
    )
      throw Error("Invalid actual draw history");
  }
  function deploy(initial: ScheduledDrawState, ref: UseRef) {
    physical(basic, initial);
    const p = program(initial, ref);
    if (initial.life <= 0) return { transitions: [] as Array<{ state: ScheduledDrawState }> };
    if (initial.scheduledDrawReceipt) throw Error("Cannot deploy during trigger resolution");
    if (
      !initial.hand.includes(ref.physicalId) ||
      initial.phase !== "main" ||
      (p.legendary &&
        initial.battlefield.some(
          (id) =>
            basic.cardFacts.find(
              (f) => f.oracleId === initial.cards.find((c) => c.physicalId === id)!.oracleId,
            )!.faces[initial.permanents[id].faceIndex].name === p.name,
        ))
    )
      return { transitions: [] as Array<{ state: ScheduledDrawState }> };
    return {
      transitions: payWindowCosts(
        {
          hand: {},
          battlefield: {},
          graveyard: {},
          command: {},
          tapped: {},
          mana: initial.mana,
          life: initial.life,
        },
        [p.printedManaCost],
      ).map((payment) => {
        const state = structuredClone(initial);
        state.mana = payment.mana;
        state.life = payment.life;
        state.hand = state.hand.filter((id) => id !== ref.physicalId);
        state.battlefield.push(ref.physicalId);
        state.permanents[ref.physicalId] = {
          faceIndex: p.source.faceIndex,
          enteredTurn: state.turn,
          controllerSinceTurn: state.turn,
          tapped: false,
        };
        physical(basic, state);
        return { state };
      }),
    };
  }
  function beginTrigger(
    initial: ScheduledDrawState,
    ref: UseRef,
    event: { stage: ScheduledDrawStage; turn: number },
  ) {
    physical(basic, initial);
    const p = program(initial, ref);
    if (event.turn !== initial.turn) throw Error("Scheduled event and physical turn disagree");
    if (initial.scheduledDrawReceipt) throw Error("A scheduled trigger is already resolving");
    if (
      initial.life <= 0 ||
      event.stage !== p.stage ||
      !initial.battlefield.includes(ref.physicalId) ||
      initial.permanents[ref.physicalId].enteredTurn >= event.turn
    )
      return { transitions: [] as Array<{ state: ScheduledDrawState }> };
    const state = structuredClone(initial);
    history(state);
    if (state.scheduledFiredTurn !== state.turn) {
      state.scheduledFiredTurn = state.turn;
      state.scheduledFiredEvents = [];
    }
    const key = JSON.stringify([ref.physicalId, p.programHash, event.stage]);
    if (state.scheduledFiredEvents?.includes(key))
      return { transitions: [] as Array<{ state: ScheduledDrawState }> };
    (state.scheduledFiredEvents ??= []).push(key);
    const body: Omit<ScheduledReceipt, "receiptHash"> = {
      schemaVersion: "BoundScheduledDrawReceipt@1",
      ...ref,
      programHash: p.programHash,
      turn: state.turn,
      stage: event.stage,
      nextInstruction: 0,
      failedMandatoryDraw: false,
    };
    state.scheduledDrawReceipt = { ...body, receiptHash: hash(body) };
    return { transitions: [{ state }] };
  }
  function pending(state: ScheduledDrawState, ref: UseRef) {
    const p = program(state, ref),
      r = state.scheduledDrawReceipt;
    if (
      !r ||
      r.physicalId !== ref.physicalId ||
      r.definitionId !== ref.definitionId ||
      r.programHash !== p.programHash ||
      r.turn !== state.turn ||
      r.stage !== p.stage
    )
      throw Error("Missing scheduled source receipt");
    const { receiptHash, ...body } = r;
    if (hash(body) !== receiptHash) throw Error("Detached scheduled event receipt");
    return { p, r };
  }
  function applyKnownStep(
    initial: ScheduledDrawState,
    ref: UseRef,
    index: number,
    choice: { knownTopCount: number },
  ) {
    const { p, r } = pending(initial, ref),
      step = p.instructions[index];
    if (p.kind !== "fixed" || !step || r.nextInstruction !== index)
      throw Error("Scheduled instruction order differs from its program");
    const state = structuredClone(initial);
    let top = choice.knownTopCount,
      failed = r.failedMandatoryDraw;
    if (
      !Number.isSafeInteger(top) ||
      top < 0 ||
      top > state.library.length ||
      state.library.slice(0, top).some((id) => !state.knownPhysicalIds.includes(id))
    )
      throw Error("Invalid actual scheduled observations");
    if (step.operation === "draw") {
      const count = Math.min(step.count, state.library.length);
      if (top < count) throw Error("Scheduled draw requires actual observations");
      const drawn = state.library.splice(0, count);
      state.hand.push(...drawn);
      history(state);
      state.scheduledDrawHistory = [...new Set([...state.scheduledDrawHistory!, ...drawn])];
      top -= count;
      failed = count < step.count;
    } else state.life -= step.count;
    const { receiptHash: _old, ...body } = r,
      next = { ...body, nextInstruction: index + 1, failedMandatoryDraw: failed };
    state.scheduledDrawReceipt = { ...next, receiptHash: hash(next) };
    return { state, knownTopCount: top };
  }
  function resolvePerCardChoice(
    inputState: ScheduledDrawState,
    ref: UseRef,
    choice: { knownTopCount: number; choice: PerCardDrawChoice },
  ) {
    const initial = structuredClone(inputState),
      { p, r } = pending(initial, ref);
    if (
      !Number.isSafeInteger(choice.knownTopCount) ||
      choice.knownTopCount < 0 ||
      choice.knownTopCount > initial.library.length ||
      initial.library
        .slice(0, choice.knownTopCount)
        .some((id) => !initial.knownPhysicalIds.includes(id))
    )
      throw Error("Invalid actual scheduled draw observations");
    if (p.kind !== "per-card" || !p.perCardProgram || r.nextInstruction !== 0)
      throw Error("Scheduled source is not pending per-card choices");
    history(initial);
    const result = resolveBoundPerCardDrawChoice(
        basic,
        p.perCardProgram,
        {
          life: initial.life,
          hand: initial.hand,
          library: initial.library,
          drawnThisTurn: initial.scheduledDrawHistory!,
          knownTop: initial.library.slice(0, choice.knownTopCount),
          scope: "declared-unmodified-own-draw-step",
        },
        choice.choice,
      ),
      state = structuredClone(initial);
    state.life = result.state.life;
    state.hand = result.state.hand;
    state.library = result.state.library;
    state.scheduledDrawHistory = result.state.drawnThisTurn;
    state.knownPhysicalIds = [
      ...new Set([...state.knownPhysicalIds, ...result.state.drawnThisTurn]),
    ];
    const { receiptHash: _old, ...body } = r,
      next = { ...body, nextInstruction: 1, failedMandatoryDraw: result.lostAfterResolution };
    state.scheduledDrawReceipt = { ...next, receiptHash: hash(next) };
    return { state, knownTopCount: result.state.knownTop.length };
  }
  function finishTrigger(initial: ScheduledDrawState, ref: UseRef) {
    const { p, r } = pending(initial, ref);
    if (r.nextInstruction !== (p.kind === "per-card" ? 1 : p.instructions.length))
      throw Error("Scheduled trigger is not complete");
    const state = structuredClone(initial);
    delete state.scheduledDrawReceipt;
    physical(basic, state);
    return { state, lostAfterResolution: r.failedMandatoryDraw || state.life <= 0 };
  }
  return {
    programs: [...programs.values()].map((p) => structuredClone(p)),
    deploy,
    beginTrigger,
    applyKnownStep,
    resolvePerCardChoice,
    finishTrigger,
  };
}
