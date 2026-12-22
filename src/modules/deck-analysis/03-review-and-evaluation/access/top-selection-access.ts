import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import {
  bindAccessSource,
  validatePhysicalAccessState,
  type AccessWindowState,
} from "./access-window";
import { payWindowCosts, validateWindowCostExpressions } from "../kernel/plan-window-state";
import { selectionLibraryView, type SelectionAccessState } from "./selection-access";
type Basic = Parameters<typeof bindAccessSource>[0];
type Ref = { oracleId: string; definitionId: string };
type Use = { physicalId: string; definitionId: string };
export const TOP_SELECTION_POLICY = Object.freeze({
  version: "BoundTopSelectionPolicy@1",
  information: "observed-prefix-only",
  effect: "move-not-draw",
  remainder: "all-legal-bottom-orders",
  payment: "printed-hand-cast-before-observation",
});
export type BoundTopSelectionProgram = {
  schemaVersion: "BoundTopSelectionProgram@1";
  programHash: string;
  sourceHash: string;
  source: Ref;
  lookCount: number;
  keepCount: number;
  printedManaCost: string;
  canRespond: boolean;
  evidenceIds: string[];
  policyVersion: string;
};
type Receipt = {
  programHash: string;
  physicalId: string;
  definitionId: string;
  receiptHash: string;
};
export type TopSelectionState = SelectionAccessState & {
  topSelectionReceipts?: Record<string, Receipt>;
};
class Unsupported extends Error {}
function need(value: unknown, message: string): asserts value {
  if (!value) throw new Unsupported(message);
}
const number = (s: string) =>
  /^\d+$/.test(s)
    ? Number(s)
    : [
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
      ].indexOf(s.toLowerCase());
export function compileBoundTopSelection(
  basic: Basic,
  ref: Ref,
): { supported: true; program: BoundTopSelectionProgram } | { supported: false; reason: string } {
  const bound = bindAccessSource(basic, ref);
  try {
    const { card, source, fact } = bound,
      face = source.face,
      a = source.ability;
    need(
      fact.faces.length === 1 &&
        card.profile.abilities.length === 1 &&
        a.kind === "spell" &&
        face.cardTypes.some((t) => t === "Instant" || t === "Sorcery"),
      "Complete single-face hand-cast source required",
    );
    need(
      face.manaCost && validateWindowCostExpressions([face.manaCost]).supported,
      "Unsupported printed payment",
    );
    need(
      "queries" in a &&
        "quantities" in a &&
        "conditions" in a &&
        a.conditions.length === 0 &&
        (!("costs" in a) ||
          a.costs === undefined ||
          (Array.isArray(a.costs) && a.costs.length === 0)),
      "Additional conditions or payments require their own model",
    );
    const match =
      /^Look at the top (\d+|one|two|three|four|five|six|seven|eight|nine|ten) cards of your library\. Put (\d+|one|two|three|four|five|six|seven|eight|nine|ten) of them into your hand and the rest on the bottom of your library in any order\.$/i.exec(
        face.oracleText ?? "",
      );
    need(match, "Source is not fixed unrestricted selection to hand and ordered bottom");
    const lookCount = number(match[1]),
      keepCount = number(match[2]);
    need(keepCount > 0 && keepCount <= lookCount, "Invalid fixed selection counts");
    need(
      a.instructions.length === 3 &&
        ["look-select", "reveal-select"].includes(String(a.instructions[0].operation)) &&
        a.instructions.slice(1).every((i) => i.operation === "move-zone"),
      "Selection declarations contain additional effects",
    );
    need(
      new RegExp(
        "^Look privately at the top " +
          lookCount +
          " cards of your library \\(without revealing them\\) and choose " +
          keepCount +
          " of them\\.$",
      ).test(a.instructions[0].statement) &&
        new RegExp(
          "^Put the " +
            keepCount +
            " chosen cards from your library into your hand \\(not a card draw per rule 121\\.5\\)\\.$",
        ).test(a.instructions[1].statement) &&
        a.instructions[2].statement ===
          "Put the rest of the looked-at cards on the bottom of your library in any order.",
      "Declared selection effects disagree with the supported printed operation",
    );
    need(
      a.quantities.length === 2 && a.quantities.every((q) => q.kind === "constant"),
      "Selection quantities must be fixed",
    );
    const counts = (keys: string[]) =>
      a.quantities
        .filter((q) => keys.includes(q.quantityKey))
        .map((q) => ("value" in q ? q.value : null));
    need(
      hash(counts(a.instructions[0].quantityKeys)) === hash([lookCount, keepCount]) &&
        hash(counts(a.instructions[1].quantityKeys)) === hash([keepCount]) &&
        a.instructions[2].quantityKeys.length === 0,
      "Bound counts differ from printed source",
    );
    need(
      a.queries.length === 3 &&
        a.queries.every(
          (q) =>
            q.kind === "objects" &&
            q.location.kind === "zone" &&
            q.location.zone === "library" &&
            q.perspective === "you" &&
            q.relation === "owned-by" &&
            q.objects.anyOf.length === 1 &&
            q.objects.anyOf[0].allOf.length === 1 &&
            q.objects.anyOf[0].allOf[0].kind === "object-kind" &&
            q.objects.anyOf[0].allOf[0].value === "card",
        ),
      "Selection requires unrestricted own-library objects",
    );
    const [look, chosen, rest] = a.queries;
    need(
      look.kind === "objects" &&
        chosen.kind === "objects" &&
        rest.kind === "objects" &&
        look.selection === "referenced-object" &&
        chosen.selection === "chosen" &&
        rest.selection === "referenced-object" &&
        look.qualifier === "top cards of your library" &&
        chosen.qualifier === "chosen from among the looked-at top cards of your library" &&
        rest.qualifier === "unselected remainder of the looked-at top cards of your library",
      "Unknown subset relationship",
    );
    need(
      hash(a.instructions[0].queryKeys) === hash([look.queryKey, chosen.queryKey]) &&
        hash(a.instructions[1].queryKeys) === hash([chosen.queryKey]) &&
        hash(a.instructions[2].queryKeys) === hash([rest.queryKey]),
      "Selection source, choice and remainder are detached",
    );
    const proof = bound.bind(
        card.abilities.find((r) => r.definitionId === ref.definitionId)!.pointer,
      ),
      body = {
        schemaVersion: "BoundTopSelectionProgram@1" as const,
        sourceHash: hash({ fact, profileHash: card.profileHash, policy: TOP_SELECTION_POLICY }),
        source: ref,
        lookCount,
        keepCount,
        printedManaCost: face.manaCost!,
        canRespond: face.cardTypes.includes("Instant"),
        evidenceIds: proof.evidenceIds,
        policyVersion: TOP_SELECTION_POLICY.version,
      };
    return { supported: true, program: { ...body, programHash: hash(body) } };
  } catch (error) {
    if (error instanceof Unsupported) return { supported: false, reason: error.message };
    throw error;
  }
}
export function enumerateTopSelectionChoices(
  ids: readonly string[],
  keep: number,
  maximumChoices: number,
) {
  if (
    new Set(ids).size !== ids.length ||
    !Number.isSafeInteger(keep) ||
    keep < 0 ||
    keep > ids.length ||
    !Number.isSafeInteger(maximumChoices) ||
    maximumChoices < 1
  )
    throw Error("Invalid selection choice input");
  const result: Array<{ selected: string[]; remainder: string[] }> = [];
  function permute(selected: string[], prefix: string[], remaining: string[]) {
    if (remaining.length) {
      for (const id of remaining)
        permute(
          selected,
          [...prefix, id],
          remaining.filter((x) => x !== id),
        );
    } else {
      if (result.length >= maximumChoices)
        throw Error("Top selection choice budget exceeded; no partial results");
      result.push({ selected, remainder: prefix });
    }
  }
  function choose(index: number, selected: string[]) {
    if (selected.length === keep) {
      permute(
        selected,
        [],
        ids.filter((id) => !selected.includes(id)),
      );
      return;
    }
    for (let i = index; i < ids.length; i++) choose(i + 1, [...selected, ids[i]]);
  }
  choose(0, []);
  return result;
}
export function createBoundTopSelectionExecutor(input: Basic, refs: readonly Ref[]) {
  const basic = structuredClone(input),
    programs = new Map<string, BoundTopSelectionProgram>();
  for (const ref of refs) {
    const c = compileBoundTopSelection(basic, ref);
    if (!c.supported) throw Error(c.reason);
    const key = JSON.stringify([ref.oracleId, ref.definitionId]);
    if (programs.has(key)) throw Error("Duplicate top selection source");
    programs.set(key, c.program);
  }
  function program(state: AccessWindowState, ref: Use) {
    const card = state.cards.find((c) => c.physicalId === ref.physicalId),
      p = card && programs.get(JSON.stringify([card.oracleId, ref.definitionId]));
    if (!p) throw Error("Unknown physical selection source");
    return p;
  }
  function beginUse(initial: TopSelectionState, ref: Use) {
    validatePhysicalAccessState(basic, initial);
    const p = program(initial, ref);
    if (
      Object.keys(initial.topSelectionReceipts ?? {}).length ||
      Object.keys(initial.selectionUseReceipts ?? {}).length ||
      Object.keys((initial as { modalSelectionReceipts?: object }).modalSelectionReceipts ?? {})
        .length
    )
      throw Error("Selection already resolving");
    if (!initial.hand.includes(ref.physicalId) || (initial.phase === "response" && !p.canRespond))
      return { transitions: [] as Array<{ state: TopSelectionState }> };
    const payments = payWindowCosts(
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
    );
    return {
      transitions: payments.map((payment) => {
        const state = structuredClone(initial);
        state.hand = state.hand.filter((id) => id !== ref.physicalId);
        state.mana = payment.mana;
        state.life = payment.life;
        const body = { programHash: p.programHash, ...ref };
        state.topSelectionReceipts = { [ref.physicalId]: { ...body, receiptHash: hash(body) } };
        return { state };
      }),
    };
  }
  function resolve(
    initial: TopSelectionState,
    ref: Use,
    choice: { knownTopCount: number; selected: string[]; remainder: string[] },
  ) {
    const p = program(initial, ref),
      receipt = initial.topSelectionReceipts?.[ref.physicalId];
    if (!receipt) throw Error("Missing paid top selection receipt");
    const { receiptHash, ...body } = receipt;
    if (
      hash(body) !== receiptHash ||
      body.programHash !== p.programHash ||
      body.physicalId !== ref.physicalId ||
      body.definitionId !== ref.definitionId
    )
      throw Error("Detached top selection receipt");
    validatePhysicalAccessState(basic, initial, [ref.physicalId]);
    selectionLibraryView(initial, choice.knownTopCount);
    const count = Math.min(p.lookCount, initial.library.length),
      observed = initial.library.slice(0, count),
      selected = choice.selected,
      remainder = choice.remainder;
    if (
      choice.knownTopCount < count ||
      observed.some((id) => !initial.knownPhysicalIds.includes(id))
    )
      throw Error("Selection requires actual prefix observations");
    if (
      selected.length !== Math.min(p.keepCount, count) ||
      selected.length + remainder.length !== count ||
      new Set([...selected, ...remainder]).size !== count ||
      [...selected, ...remainder].some((id) => !observed.includes(id))
    )
      throw Error("Invalid selected subset or remainder");
    const state = structuredClone(initial);
    state.hand.push(...selected);
    state.library = [...state.library.slice(count), ...remainder];
    state.selectionBottomPhysicalIds = [
      ...(state.selectionBottomPhysicalIds ?? []).filter((id) => !observed.includes(id)),
      ...remainder,
    ];
    delete state.topSelectionReceipts![ref.physicalId];
    state.graveyard.push(ref.physicalId);
    validatePhysicalAccessState(basic, state);
    return {
      state,
      knownTopCount: choice.knownTopCount - count,
      drawnPhysicalIds: [] as string[],
      lost: false as const,
    };
  }
  return { programs: [...programs.values()], beginUse, resolve };
}
