import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import {
  bindAccessSource,
  validatePhysicalAccessState,
  type AccessWindowState,
} from "./access-window";
import { payWindowCosts, validateWindowCostExpressions } from "../kernel/plan-window-state";
type Basic = Parameters<typeof bindAccessSource>[0];
type Decl = Extract<
  Basic["intrinsicCapabilities"]["cards"][number]["profile"]["abilities"][number],
  { queries: unknown }
>;
type Ref = { oracleId: string; definitionId: string };
type UseRef = { physicalId: string; definitionId: string };
export type SelectionStep = {
  operation: "scry" | "surveil" | "look-order" | "shuffle" | "draw";
  count: number;
  optional: boolean;
  definitionId: string;
  locator: string;
  evidenceIds: string[];
};
export const BOUND_SELECTION_ACCESS_POLICY = Object.freeze({
  version: "BoundSelectionAccessPolicy@1",
  source: "bound-whole-face-hand-cast",
  information: "observed-library-prefix-only",
  positionKnowledge: "ordered-known-top-and-bottom",
  shuffle: "invalidate-position-knowledge-not-observation-history",
  payment: "before-observation-and-fresh-per-use",
  capacity: "explicit-failure-without-partial-choices",
  scope: "fixed-quantities-and-bound-optional-buyback",
});
export type BoundSelectionAccessProgram = {
  schemaVersion: "BoundSelectionAccessProgram@1";
  policyVersion: typeof BOUND_SELECTION_ACCESS_POLICY.version;
  programHash: string;
  sourceHash: string;
  source: {
    oracleId: string;
    definitionId: string;
    profileHash: string;
    semanticKey: string;
    faceIndex: number;
  };
  printedManaCost: string;
  canRespond: boolean;
  buybackCost: string | null;
  instructions: SelectionStep[];
  evidenceIds: string[];
};
type Receipt = {
  schemaVersion: "BoundSelectionUseReceipt@1";
  programHash: string;
  physicalId: string;
  definitionId: string;
  buyback: boolean;
  nextInstruction: number;
  costStrings: string[];
  paymentMana: AccessWindowState["mana"];
  paymentLife: number;
  receiptHash: string;
};
export type SelectionAccessState = AccessWindowState & {
  selectionBottomPhysicalIds?: string[];
  selectionUseReceipts?: Record<string, Receipt>;
};
class UnsupportedSelection extends Error {}
function need(condition: unknown, message: string): asserts condition {
  if (!condition) throw new UnsupportedSelection(message);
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
  zero: 0,
};
const literal = (s: string) => (/^\d+$/.test(s) ? Number(s) : words[s.toLowerCase()]);
export function compileBoundSelectionAccessProgram(
  basic: Basic,
  ref: Ref,
):
  { supported: true; program: BoundSelectionAccessProgram } | { supported: false; reason: string } {
  const bound = bindAccessSource(basic, ref);
  try {
    const { card, source, fact } = bound,
      face = source.face;
    need(
      source.ability.kind === "spell" &&
        face.cardTypes.some((t) => t === "Instant" || t === "Sorcery"),
      "Only a bound hand-cast spell face is supported",
    );
    need(fact.faces.length === 1, "Alternate selection faces require a declared mode");
    need(
      face.manaCost && validateWindowCostExpressions([face.manaCost]).supported,
      "Variable or unsupported printed selection payment",
    );
    const instructions: SelectionStep[] = [],
      evidence = new Set<string>(),
      statics: Decl[] = [];
    const ordered = card.profile.abilities
      .map((ability, index) => ({ ability, index }))
      .filter((row) => row.ability.origin.faceIndex === face.faceIndex)
      .sort(
        (a, b) =>
          Math.min(...a.ability.origin.lineIndexes) - Math.min(...b.ability.origin.lineIndexes) ||
          a.index - b.index,
      );
    for (const { ability: raw, index } of ordered) {
      const proof = bound.bind("/abilities/" + index);
      for (const lineIndex of raw.origin.lineIndexes) {
        const line = face.abilityLines.find((l) => l.lineIndex === lineIndex);
        if (
          !line ||
          line.evidence.sourceId !== fact.oracleId ||
          line.evidence.excerpt !== line.text
        )
          throw Error("Selection source evidence binding mismatch");
        evidence.add(line.evidence.evidenceId);
      }
      need(
        "queries" in raw && "quantities" in raw && "conditions" in raw,
        "Selection clauses need bound declarations",
      );
      const ability = raw as Decl;
      if (ability.kind !== "spell") {
        statics.push(ability);
        continue;
      }
      for (const condition of ability.conditions)
        need(
          condition.kind === "resolution" &&
            /shuffl/i.test(condition.statement) &&
            /optional/i.test(condition.statement),
          "Conditional selection clause needs a state program",
        );
      for (const [ii, item] of ability.instructions.entries()) {
        const text = item.statement.trim(),
          operation = String(item.operation),
          quantities = ability.quantities.filter((q) => item.quantityKeys.includes(q.quantityKey)),
          queries = ability.queries.filter((q) => item.queryKeys.includes(q.queryKey)),
          locator = "/abilities/" + index + "/instructions/" + ii;
        const amount =
          quantities.length === 1 &&
          quantities[0].kind === "constant" &&
          Number.isSafeInteger(quantities[0].value) &&
          quantities[0].value >= 0
            ? quantities[0].value
            : null;
        const lineText = ability.origin.lineIndexes
            .map((i) => face.abilityLines.find((l) => l.lineIndex === i)!.text)
            .join(" "),
          ownPlayer =
            queries.length === 1 && queries[0].kind === "players" && queries[0].players === "you";
        const step = (operation: SelectionStep["operation"], count: number, optional = false) =>
          instructions.push({
            operation,
            count,
            optional,
            definitionId: proof.binding.definitionId,
            locator,
            evidenceIds: proof.evidenceIds,
          });
        if (operation === "scry" || operation === "surveil") {
          const match = new RegExp("^" + operation + " (\\d+)\\b", "i").exec(text);
          need(
            amount !== null && match && Number(match[1]) === amount && ownPlayer,
            "Selection count or beneficiary differs from its bound clause",
          );
          need(
            new RegExp("\\b" + operation + " " + amount + "\\b", "i").test(lineText),
            "Selection count is not in the source evidence",
          );
          step(operation, amount);
        } else if (operation === "look-select" || operation === "look") {
          const match =
            /^Look at the top (\d+|one|two|three|four|five|six|seven|eight|nine|ten) cards? of your library, then put them back in any order\.$/i.exec(
              text,
            );
          need(
            match && amount !== null && literal(match[1]) === amount,
            "Look selection is not a fixed reorder-only clause",
          );
          need(
            queries.length === 1 &&
              queries[0].kind === "objects" &&
              queries[0].location.kind === "zone" &&
              queries[0].location.zone === "library" &&
              queries[0].perspective === "you" &&
              queries[0].relation === "owned-by" &&
              queries[0].objects.anyOf.length === 1 &&
              queries[0].objects.anyOf[0].allOf.every(
                (p) => p.kind === "object-kind" && p.value === "card",
              ),
            "Look selection is not bound to unrestricted own-library cards",
          );
          need(lineText.includes(text), "Reorder clause is not bound to its printed source");
          step("look-order", amount);
        } else if (operation === "draw") {
          const match =
            /^(?:Then )?Draw (a|an|\d+|one|two|three|four|five|six|seven|eight|nine|ten) cards?\.$/i.exec(
              text,
            );
          need(
            match && amount !== null && literal(match[1]) === amount && ownPlayer,
            "Draw is not a fixed mandatory controller clause",
          );
          need(
            new RegExp("\\bdraw " + match[1] + " cards?", "i").test(lineText),
            "Draw clause is not bound to its source",
          );
          step("draw", amount);
        } else if (operation === "shuffle") {
          need(
            /^You may shuffle(?: your library)?\.$/i.test(text) ||
              /^Shuffle your library\.$/i.test(text),
            "Shuffle needs an explicit own-library clause",
          );
          need(ownPlayer, "Shuffle owner is not the selected controller");
          need(
            /\b(?:you may )?shuffle(?: your library)?\./i.test(lineText),
            "Shuffle is not in its source line",
          );
          step("shuffle", 0, /\bmay\b/i.test(text));
        } else
          throw new UnsupportedSelection(
            "Additional selection spell operation needs a transition: " + operation,
          );
      }
    }
    need(
      instructions.some((i) => ["scry", "surveil", "look-order"].includes(i.operation)),
      "No bound selection operation is supplied",
    );
    let buybackCost: string | null = null;
    if (statics.length) {
      const lines = face.abilityLines.filter((l) => /^Buyback\s+\{\d+\}/i.test(l.text));
      need(lines.length === 1, "Other source abilities require casting and replacement checks");
      buybackCost = /^Buyback\s+(\{\d+\})/i.exec(lines[0].text)![1];
      need(
        statics.length === 3 &&
          statics.every(
            (a) =>
              a.kind === "static" &&
              a.origin.lineIndexes.length === 1 &&
              a.origin.lineIndexes[0] === lines[0].lineIndex,
          ),
        "Buyback declarations do not share one bound source line",
      );
      const operations = statics
        .flatMap((a) => a.instructions.map((i) => String(i.operation)))
        .sort();
      need(
        JSON.stringify(operations) ===
          JSON.stringify(["additional-cost", "keyword", "replacement-effect"]),
        "Buyback declarations have extra effects",
      );
      need(
        statics.some((a) =>
          a.instructions.some((i) => "keyword" in i && String(i.keyword) === "buyback"),
        ),
        "Buyback keyword is absent",
      );
      for (const a of statics)
        for (const instruction of a.instructions) {
          need(/buyback/i.test(instruction.statement), "Buyback supplement is not linked");
          if (instruction.operation === "additional-cost") {
            need(
              instruction.statement.includes(buybackCost),
              "Buyback payment differs from its printed amount",
            );
            const amounts = a.quantities.filter((q) =>
              instruction.quantityKeys.includes(q.quantityKey),
            );
            need(
              amounts.length === 1 &&
                amounts[0].kind === "constant" &&
                amounts[0].value === Number(buybackCost.slice(1, -1)),
              "Buyback quantity differs from printed cost",
            );
          }
          if (instruction.operation === "replacement-effect")
            need(
              /if the buyback cost was paid, put this spell into its owner's hand instead of into that player's graveyard as it resolves\./i.test(
                instruction.statement,
              ),
              "Buyback replacement has a different destination",
            );
        }
    }
    const body: Omit<BoundSelectionAccessProgram, "programHash"> = {
      schemaVersion: "BoundSelectionAccessProgram@1",
      policyVersion: BOUND_SELECTION_ACCESS_POLICY.version,
      sourceHash: hash({
        fact,
        profileHash: card.profileHash,
        semanticKey: card.semanticKey,
        policy: BOUND_SELECTION_ACCESS_POLICY,
      }),
      source: {
        oracleId: ref.oracleId,
        definitionId: ref.definitionId,
        profileHash: card.profileHash,
        semanticKey: card.semanticKey,
        faceIndex: face.faceIndex,
      },
      printedManaCost: face.manaCost!,
      canRespond: face.cardTypes.includes("Instant"),
      buybackCost,
      instructions,
      evidenceIds: [...evidence].sort(),
    };
    return { supported: true, program: { ...body, programHash: hash(body) } };
  } catch (error) {
    if (error instanceof UnsupportedSelection) return { supported: false, reason: error.message };
    throw error;
  }
}
export function selectionLibraryView(state: SelectionAccessState, knownTopCount: number) {
  const bottom = state.selectionBottomPhysicalIds ?? [];
  if (
    !Number.isSafeInteger(knownTopCount) ||
    knownTopCount < 0 ||
    knownTopCount > state.library.length ||
    new Set(bottom).size !== bottom.length ||
    bottom.length + knownTopCount > state.library.length ||
    bottom.some((id, i) => state.library[state.library.length - bottom.length + i] !== id)
  )
    throw Error("Invalid known library-end positions");
  if (
    [...state.library.slice(0, knownTopCount), ...bottom].some(
      (id) => !state.knownPhysicalIds.includes(id),
    )
  )
    throw Error("Known library ends require actual observations");
  return {
    knownTopPhysicalIds: state.library.slice(0, knownTopCount),
    unknownPhysicalIds: state.library.slice(knownTopCount, state.library.length - bottom.length),
    knownBottomPhysicalIds: [...bottom],
  };
}
export function normalizeSelectionLibraryKnowledge(
  state: SelectionAccessState,
  knownTopCount: number,
) {
  const view = selectionLibraryView(state, knownTopCount);
  if (!view.unknownPhysicalIds.length && view.knownBottomPhysicalIds.length) {
    const next = structuredClone(state);
    next.selectionBottomPhysicalIds = [];
    return { state: next, knownTopCount: state.library.length };
  }
  return { state, knownTopCount };
}
export function resetSelectionLibraryKnowledge<T extends SelectionAccessState>(state: T) {
  const next = structuredClone(state);
  next.selectionBottomPhysicalIds = [];
  return next;
}
export function enumerateBoundSelectionChoices(
  ids: readonly string[],
  kind: "scry" | "surveil" | "look-order",
  maximumChoices: number,
) {
  if (
    new Set(ids).size !== ids.length ||
    !Number.isSafeInteger(maximumChoices) ||
    maximumChoices < 1
  )
    throw Error("Invalid observed selection choice budget");
  const result: Array<{ top: string[]; moved: string[] }> = [];
  function permute(prefix: string[], remaining: string[]) {
    if (remaining.length) {
      for (const id of remaining)
        permute(
          [...prefix, id],
          remaining.filter((item) => item !== id),
        );
      return;
    }
    for (let cut = kind === "look-order" ? prefix.length : 0; cut <= prefix.length; cut++) {
      if (result.length >= maximumChoices)
        throw Error("Selection choice budget exceeded; no partial choices");
      result.push({ top: prefix.slice(0, cut), moved: prefix.slice(cut) });
    }
  }
  permute([], [...ids]);
  return result;
}
export function createBoundSelectionAccessExecutor(input: Basic, refs: readonly Ref[]) {
  const basic = structuredClone(input),
    programs = new Map<string, BoundSelectionAccessProgram>();
  for (const ref of refs) {
    const c = compileBoundSelectionAccessProgram(basic, ref);
    if (!c.supported) throw Error("Unsupported prepared selection source: " + c.reason);
    const key = JSON.stringify([ref.oracleId, ref.definitionId]);
    if (programs.has(key)) throw Error("Duplicate selection program");
    programs.set(key, c.program);
  }
  function program(state: SelectionAccessState, ref: UseRef) {
    const card = state.cards.find((c) => c.physicalId === ref.physicalId),
      p = card && programs.get(JSON.stringify([card.oracleId, ref.definitionId]));
    if (!p) throw Error("Unknown physical selection source");
    return p;
  }
  function pending(state: SelectionAccessState, ref: UseRef) {
    const p = program(state, ref),
      receipt = state.selectionUseReceipts?.[ref.physicalId];
    if (
      !receipt ||
      receipt.programHash !== p.programHash ||
      receipt.definitionId !== ref.definitionId ||
      receipt.physicalId !== ref.physicalId
    )
      throw Error("Missing source-bound selection resolution receipt");
    const { receiptHash, ...body } = receipt;
    if (hash(body) !== receiptHash) throw Error("Detached selection payment receipt");
    if (
      ["hand", "library", "battlefield", "graveyard", "exile", "command"].some((zone) =>
        state[zone as "hand"].includes(ref.physicalId),
      )
    )
      throw Error("Resolving selection source is duplicated in a zone");
    return p;
  }
  function beginUse(initial: SelectionAccessState, ref: UseRef & { buyback: boolean }) {
    validatePhysicalAccessState(basic, initial);
    const p = program(initial, ref);
    if (
      !initial.hand.includes(ref.physicalId) ||
      (initial.phase === "response" && !p.canRespond) ||
      (ref.buyback && !p.buybackCost)
    )
      return { transitions: [] as Array<{ state: SelectionAccessState }> };
    if (initial.selectionUseReceipts && Object.keys(initial.selectionUseReceipts).length)
      throw Error("Cannot cast another selection source during resolution");
    const costStrings = [p.printedManaCost, ...(ref.buyback ? [p.buybackCost!] : [])],
      payments = payWindowCosts(
        {
          hand: {},
          battlefield: {},
          graveyard: {},
          command: {},
          tapped: {},
          mana: initial.mana,
          life: initial.life,
        },
        costStrings,
      );
    return {
      transitions: payments.map((payment) => {
        const next = structuredClone(initial);
        next.hand = next.hand.filter((id) => id !== ref.physicalId);
        next.mana = payment.mana;
        next.life = payment.life;
        const body: Omit<Receipt, "receiptHash"> = {
          schemaVersion: "BoundSelectionUseReceipt@1",
          programHash: p.programHash,
          physicalId: ref.physicalId,
          definitionId: ref.definitionId,
          buyback: ref.buyback,
          nextInstruction: 0,
          costStrings,
          paymentMana: payment.mana,
          paymentLife: payment.life,
        };
        next.selectionUseReceipts = { [ref.physicalId]: { ...body, receiptHash: hash(body) } };
        return { state: next };
      }),
    };
  }
  function applyKnownStep(
    initial: SelectionAccessState,
    ref: UseRef,
    index: number,
    choice: { knownTopCount: number; top?: string[]; moved?: string[]; shuffle?: boolean },
  ) {
    const p = pending(initial, ref),
      step = p.instructions[index];
    if (!step || initial.selectionUseReceipts![ref.physicalId].nextInstruction !== index)
      throw Error("Selection step order differs from the bound program");
    const next = structuredClone(initial);
    let knownTopCount = choice.knownTopCount,
      lost = false;
    selectionLibraryView(next, knownTopCount);
    if (step.operation === "shuffle") {
      if (typeof choice.shuffle !== "boolean" || (!step.optional && !choice.shuffle))
        throw Error("Missing legal shuffle choice");
      if (choice.shuffle) {
        next.selectionBottomPhysicalIds = [];
        knownTopCount = 0;
      }
    } else if (step.operation === "draw") {
      const normalized = normalizeSelectionLibraryKnowledge(next, knownTopCount);
      knownTopCount = normalized.knownTopCount;
      Object.assign(next, normalized.state);
      const available = Math.min(step.count, next.library.length);
      if (knownTopCount < available) throw Error("Draw requires actual top observations");
      const moved = next.library.splice(0, available);
      next.hand.push(...moved);
      knownTopCount -= available;
      lost = available < step.count;
    } else {
      const count = Math.min(step.count, next.library.length),
        observed = next.library.slice(0, count),
        top = choice.top ?? [],
        moved = choice.moved ?? [];
      if (knownTopCount < count || observed.some((id) => !next.knownPhysicalIds.includes(id)))
        throw Error("Selection requires actual prefix observations");
      if (
        new Set([...top, ...moved]).size !== count ||
        top.length + moved.length !== count ||
        [...top, ...moved].some((id) => !observed.includes(id)) ||
        (step.operation === "look-order" && moved.length)
      )
        throw Error("Invalid observed selection partition or duplicate physical card");
      next.library = [
        ...top,
        ...next.library.slice(count),
        ...(step.operation === "scry" ? moved : []),
      ];
      next.selectionBottomPhysicalIds = [
        ...(next.selectionBottomPhysicalIds ?? []).filter((id) => !observed.includes(id)),
        ...(step.operation === "scry" ? moved : []),
      ];
      if (step.operation === "surveil") next.graveyard.push(...moved);
      knownTopCount = knownTopCount - count + top.length;
    }
    const { receiptHash: _prior, ...prior } = next.selectionUseReceipts![ref.physicalId],
      body = { ...prior, nextInstruction: index + 1 };
    next.selectionUseReceipts![ref.physicalId] = { ...body, receiptHash: hash(body) };
    return { state: next, knownTopCount, lost };
  }
  function finishUse(initial: SelectionAccessState, ref: UseRef) {
    const p = pending(initial, ref);
    if (initial.selectionUseReceipts![ref.physicalId].nextInstruction !== p.instructions.length)
      throw Error("Selection program is not complete");
    const next = structuredClone(initial),
      receipt = next.selectionUseReceipts![ref.physicalId];
    delete next.selectionUseReceipts![ref.physicalId];
    next[receipt.buyback ? "hand" : "graveyard"].push(ref.physicalId);
    validatePhysicalAccessState(basic, next);
    return { state: next };
  }
  return {
    programs: [...programs.values()].map((p) => structuredClone(p)),
    beginUse,
    applyKnownStep,
    finishUse,
    libraryView: selectionLibraryView,
  };
}
