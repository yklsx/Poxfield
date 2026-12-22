import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { bindAccessSource, validatePhysicalAccessState } from "./access-window";
import {
  compileBoundSelectionAccessProgram,
  createBoundSelectionAccessExecutor,
  selectionLibraryView,
  normalizeSelectionLibraryKnowledge,
  BOUND_SELECTION_ACCESS_POLICY,
  type BoundSelectionAccessProgram,
  type SelectionAccessState,
  type SelectionStep,
} from "./selection-access";
import { projectRoleModeConstraints } from "../roles/role-mode-allocation";
import { payWindowCosts, validateWindowCostExpressions } from "../kernel/plan-window-state";
import {
  v15AbilitySchema,
  type V15RuleAlignedProfile,
} from "@/modules/data-foundation/semantics/rule-declarations-v15";
type Basic = Parameters<typeof bindAccessSource>[0];
type Ref = { oracleId: string; definitionId: string };
type UseRef = { physicalId: string; definitionId: string };
type Ability = V15RuleAlignedProfile["abilities"][number];
export const BOUND_MODAL_SELECTION_POLICY = Object.freeze({
  version: "BoundSelectionAccessPolicy@2",
  fixedGrammar: BOUND_SELECTION_ACCESS_POLICY,
  scope: "declared-self-selection-and-explicit-up-to-graveyard-pair",
  modeChoice: "distinct-bound-options-before-observation",
  variablePayment: "casting-chosen-X-in-printed-cost-not-card-mana-value",
  outsidePolicy: "retained-never-credited",
  graveyardScope: "own-explicit-noncommander-card-targets",
  playerScope: "controller-as-explicit-target-under-declared-no-interference-state",
});
export type ModalSelectionChoice = {
  chosenX: number;
  selectedOptionLines: number[];
  beneficiary: "you";
  graveyardTargets: string[];
};
export type ModalSelectionStep = Omit<SelectionStep, "operation" | "count"> & {
  operation: "scry" | "draw" | "exile-graveyard-targets";
  count: number | "X";
};
export type BoundModalSelectionProgram = Omit<
  BoundSelectionAccessProgram,
  "schemaVersion" | "policyVersion" | "buybackCost" | "instructions"
> & {
  schemaVersion: "BoundSelectionAccessProgram@2";
  policyVersion: "BoundSelectionAccessPolicy@2";
  buybackCost: null;
  instructions: ModalSelectionStep[];
  modal: {
    groupId: string;
    headerEvidenceId: string;
    requiredChoices: 2;
    selectedOptionLines: number[];
    outsideDeclaredPolicyLines: number[];
    optionCoverage: Array<{
      lineIndex: number;
      definitionIds: string[];
      instructionLocators: string[];
      status: "declared" | "outside-declared-access-policy";
    }>;
  };
};
export type AnySelectionProgram = BoundSelectionAccessProgram | BoundModalSelectionProgram;
type ModalReceipt = {
  schemaVersion: "BoundSelectionUseReceipt@2";
  programHash: string;
  physicalId: string;
  definitionId: string;
  choice: ModalSelectionChoice;
  nextInstruction: number;
  costStrings: string[];
  paymentMana: SelectionAccessState["mana"];
  paymentLife: number;
  failedMandatoryDraw: boolean;
  receiptHash: string;
};
export type ModalSelectionState = SelectionAccessState & {
  modalSelectionReceipts?: Record<string, ModalReceipt>;
};
/** A declared observed strategy, not enumeration of every legal permutation. */
export function enumerateDeclaredModalSelectionChoices(
  ids: readonly string[],
  priority: (id: string) => number,
) {
  if (new Set(ids).size !== ids.length) throw Error("Duplicate observed modal selection objects");
  const ordered = ids.map((id, index) => ({ id, index, rank: priority(id) }));
  if (ordered.some((r) => !Number.isFinite(r.rank))) throw Error("Invalid observed modal priority");
  ordered.sort((a, b) => b.rank - a.rank || a.index - b.index);
  const ranked = ordered.map((r) => r.id),
    wanted = ordered.filter((r) => r.rank > 0).map((r) => r.id),
    other = ordered.filter((r) => r.rank <= 0).map((r) => r.id);
  return [
    ...new Map(
      [
        { top: [...ids], moved: [] },
        { top: ranked, moved: [] },
        { top: wanted, moved: other },
        { top: [], moved: [...ids] },
      ].map((c) => [hash(c), c]),
    ).values(),
  ];
}
class UnsupportedModalSelection extends Error {}
function need(value: unknown, message: string): asserts value {
  if (!value) throw new UnsupportedModalSelection(message);
}
const unrestrictedCard = (query: Ability["queries"][number]) =>
  query.kind === "objects" &&
  query.objects.anyOf.length === 1 &&
  query.objects.anyOf[0].allOf.length === 1 &&
  query.objects.anyOf[0].allOf[0].kind === "object-kind" &&
  query.objects.anyOf[0].allOf[0].value === "card";
export function compileBoundSelectionAccessProgramV2(
  basic: Basic,
  ref: Ref,
): { supported: true; program: AnySelectionProgram } | { supported: false; reason: string } {
  const bound = bindAccessSource(basic, ref),
    { card, source, fact } = bound,
    face = source.face;
  if (
    !face.manaCost?.includes("{X}") ||
    !face.abilityLines.some((l) => /^Choose two\s*[—–-]$/.test(l.text))
  )
    return compileBoundSelectionAccessProgram(basic, ref);
  try {
    need(
      fact.faces.length === 1 &&
        source.ability.kind === "spell" &&
        face.cardTypes.some((t) => ["Instant", "Sorcery"].includes(t)),
      "Variable modal access requires one hand-cast spell face",
    );
    need(
      /^\{X\}(?:\{(?:[WUBRGC]|\d+)\})+$/.test(face.manaCost) &&
        validateWindowCostExpressions([face.manaCost.replace("{X}", "{0}")]).supported,
      "Modal variable payment is not one casting X plus fixed printed symbols",
    );
    const groups = projectRoleModeConstraints(basic).groups.filter(
      (g) => g.oracleId === ref.oracleId && g.faceIndex === face.faceIndex,
    );
    need(groups.length === 1, "Modal access requires one complete bound choice group");
    const group = groups[0];
    need(
      !group.unsupportedReason &&
        !group.conditionalExpansion &&
        group.minimum === 2 &&
        group.maximum === 2,
      "Modal access requires exactly two distinct ordinary modes",
    );
    const byLine = new Map<
        number,
        Array<{ ability: Ability; index: number; definitionId: string; evidenceIds: string[] }>
      >(),
      allEvidence = new Set<string>();
    for (const [index, raw] of card.profile.abilities.entries()) {
      need(
        raw.kind === "spell" &&
          "queries" in raw &&
          "quantities" in raw &&
          "conditions" in raw &&
          raw.origin.faceIndex === face.faceIndex &&
          raw.origin.lineIndexes.length === 1,
        "Additional source abilities require a separate casting or lifecycle model",
      );
      const proof = bound.bind("/abilities/" + index),
        lineIndex = raw.origin.lineIndexes[0],
        line = face.abilityLines.find((l) => l.lineIndex === lineIndex);
      if (!line || line.evidence.sourceId !== fact.oracleId || line.evidence.excerpt !== line.text)
        throw Error("Modal source evidence binding mismatch");
      for (const id of proof.evidenceIds) allEvidence.add(id);
      need(
        line.evidence.evidenceId === group.headerEvidenceId ||
          group.optionLines.includes(lineIndex),
        "Spell clause is outside the declared modal block",
      );
      const parsed = v15AbilitySchema.safeParse(raw);
      need(parsed.success, "Modal declarations require a supported typed grammar");
      const rows = byLine.get(lineIndex) ?? [];
      rows.push({
        ability: parsed.data,
        index,
        definitionId: proof.binding.definitionId,
        evidenceIds: proof.evidenceIds,
      });
      byLine.set(lineIndex, rows);
    }
    const headerLine = face.abilityLines.find(
        (l) => l.evidence.evidenceId === group.headerEvidenceId,
      )!,
      header = byLine.get(headerLine.lineIndex);
    need(header?.length === 1, "Modal header is not independently bound");
    const h = header[0].ability;
    need(
      h.conditions.length === 0 &&
        h.instructions.length === 1 &&
        h.instructions[0].operation === "choice" &&
        h.quantities.some(
          (q) =>
            h.instructions[0].quantityKeys.includes(q.quantityKey) &&
            q.kind === "constant" &&
            q.value === 2,
        ),
      "Modal header cardinality differs from its source",
    );
    const selected = group.optionLines.find(
        (line) =>
          face.abilityLines
            .find((l) => l.lineIndex === line)!
            .text.replace(/^\s*•\s*/, "")
            .trim() === "Target player scries X, then draws a card.",
      ),
      grave = group.optionLines.find(
        (line) =>
          face.abilityLines
            .find((l) => l.lineIndex === line)!
            .text.replace(/^\s*•\s*/, "")
            .trim() === "Exile up to X target cards from graveyards.",
      );
    need(
      selected !== undefined && grave !== undefined && selected !== grave,
      "Declared access pair needs bound targeted scry/draw and up-to graveyard exile",
    );
    const selectionRows = byLine.get(selected),
      graveRows = byLine.get(grave);
    need(
      selectionRows?.length === 1 && graveRows?.length === 1,
      "Selected modes have ambiguous ability bindings",
    );
    const a = selectionRows[0],
      g = graveRows[0];
    need(a.definitionId === ref.definitionId, "Selected source reference is not the access mode");
    need(
      a.ability.conditions.length === 0 && g.ability.conditions.length === 0,
      "Conditional modes require a state prerequisite",
    );
    const chosen = (ability: Ability, keys: string[]) =>
      ability.quantities.some(
        (q) =>
          keys.includes(q.quantityKey) &&
          q.kind === "chosen-value" &&
          q.symbol === "X" &&
          q.chosenAt === "casting",
      );
    need(
      a.ability.instructions.length === 2 &&
        a.ability.instructions[0].operation === "scry" &&
        a.ability.instructions[1].operation === "draw",
      "Selection mode has additional or reordered effects",
    );
    const scry = a.ability.instructions[0],
      draw = a.ability.instructions[1],
      players = a.ability.queries.filter(
        (q) => q.kind === "players" && q.players === "target-player",
      ),
      libraries = a.ability.queries.filter(
        (q) =>
          q.kind === "objects" &&
          q.location.kind === "zone" &&
          q.location.zone === "library" &&
          q.perspective === "target-player" &&
          q.relation === "owned-by" &&
          unrestrictedCard(q),
      );
    need(
      players.length === 1 &&
        libraries.length === 1 &&
        scry.queryKeys.includes(players[0].queryKey) &&
        scry.queryKeys.includes(libraries[0].queryKey) &&
        draw.queryKeys.length === 1 &&
        draw.queryKeys[0] === players[0].queryKey &&
        chosen(a.ability, scry.quantityKeys),
      "Selection mode has a different beneficiary, library or X",
    );
    need(
      a.ability.quantities.filter((q) => draw.quantityKeys.includes(q.quantityKey)).length === 1 &&
        a.ability.quantities.some(
          (q) =>
            draw.quantityKeys.includes(q.quantityKey) && q.kind === "constant" && q.value === 1,
        ),
      "Selection mode draw quantity differs from the source",
    );
    need(
      g.ability.instructions.length === 1 && g.ability.instructions[0].operation === "move-zone",
      "Graveyard mode has extra effects",
    );
    const exile = g.ability.instructions[0];
    need(
      /^Exile up to X target cards from graveyards\.$/.test(exile.statement) &&
        chosen(g.ability, exile.quantityKeys),
      "Graveyard exile differs from the printed X",
    );
    const queries = g.ability.queries.filter((q) => exile.queryKeys.includes(q.queryKey));
    need(
      queries.length === 1 &&
        queries[0].kind === "objects" &&
        queries[0].location.kind === "zone" &&
        queries[0].location.zone === "graveyard" &&
        queries[0].selection === "up-to" &&
        queries[0].perspective === "any" &&
        queries[0].relation === "any" &&
        unrestrictedCard(queries[0]),
      "Graveyard target selector has an extra restriction",
    );
    need(
      g.ability.quantities.some(
        (q) =>
          exile.quantityKeys.includes(q.quantityKey) &&
          q.kind === "chosen-number" &&
          q.minimum === 0,
      ),
      "Zero through X targets are not declared",
    );
    const instructions: ModalSelectionStep[] = [
      {
        operation: "scry",
        count: "X",
        optional: false,
        definitionId: a.definitionId,
        locator: "/abilities/" + a.index + "/instructions/0",
        evidenceIds: a.evidenceIds,
      },
      {
        operation: "draw",
        count: 1,
        optional: false,
        definitionId: a.definitionId,
        locator: "/abilities/" + a.index + "/instructions/1",
        evidenceIds: a.evidenceIds,
      },
      {
        operation: "exile-graveyard-targets",
        count: "X",
        optional: false,
        definitionId: g.definitionId,
        locator: "/abilities/" + g.index + "/instructions/0",
        evidenceIds: g.evidenceIds,
      },
    ];
    const selectedOptionLines = [selected, grave].sort((x, y) => x - y);
    need(
      selectedOptionLines[0] === selected,
      "Declared mode execution order differs from the printed order",
    );
    const body: Omit<BoundModalSelectionProgram, "programHash"> = {
      schemaVersion: "BoundSelectionAccessProgram@2",
      policyVersion: BOUND_MODAL_SELECTION_POLICY.version,
      sourceHash: hash({
        fact,
        profileHash: card.profileHash,
        semanticKey: card.semanticKey,
        policy: BOUND_MODAL_SELECTION_POLICY,
      }),
      source: {
        oracleId: ref.oracleId,
        definitionId: ref.definitionId,
        profileHash: card.profileHash,
        semanticKey: card.semanticKey,
        faceIndex: face.faceIndex,
      },
      printedManaCost: face.manaCost,
      canRespond: face.cardTypes.includes("Instant"),
      buybackCost: null,
      instructions,
      evidenceIds: [...allEvidence].sort(),
      modal: {
        groupId: group.groupId,
        headerEvidenceId: group.headerEvidenceId,
        requiredChoices: 2,
        selectedOptionLines,
        outsideDeclaredPolicyLines: group.optionLines.filter(
          (line) => !selectedOptionLines.includes(line),
        ),
        optionCoverage: group.optionLines.map((line) => ({
          lineIndex: line,
          definitionIds: (byLine.get(line) ?? []).map((r) => r.definitionId),
          instructionLocators: (byLine.get(line) ?? []).flatMap((r) =>
            r.ability.instructions.map((_, i) => "/abilities/" + r.index + "/instructions/" + i),
          ),
          status: selectedOptionLines.includes(line)
            ? "declared"
            : "outside-declared-access-policy",
        })),
      },
    };
    return { supported: true, program: { ...body, programHash: hash(body) } };
  } catch (error) {
    if (error instanceof UnsupportedModalSelection)
      return { supported: false, reason: error.message };
    throw error;
  }
}
export function createBoundSelectionAccessExecutorV2(input: Basic, refs: readonly Ref[]) {
  const basic = structuredClone(input),
    programs = new Map<string, AnySelectionProgram>();
  for (const ref of refs) {
    const result = compileBoundSelectionAccessProgramV2(basic, ref);
    if (!result.supported) throw Error("Unsupported selected source: " + result.reason);
    const key = JSON.stringify([ref.oracleId, ref.definitionId]);
    if (programs.has(key)) throw Error("Duplicate selection source");
    programs.set(key, result.program);
  }
  const fixed = createBoundSelectionAccessExecutor(
    basic,
    refs.filter(
      (ref) =>
        programs.get(JSON.stringify([ref.oracleId, ref.definitionId]))!.schemaVersion ===
        "BoundSelectionAccessProgram@1",
    ),
  );
  function program(state: ModalSelectionState, ref: UseRef) {
    const card = state.cards.find((c) => c.physicalId === ref.physicalId),
      p = card && programs.get(JSON.stringify([card.oracleId, ref.definitionId]));
    if (!p) throw Error("Unknown modal physical source");
    return p;
  }
  function pending(state: ModalSelectionState, ref: UseRef) {
    const p = program(state, ref),
      r = state.modalSelectionReceipts?.[ref.physicalId];
    if (
      p.schemaVersion !== "BoundSelectionAccessProgram@2" ||
      !r ||
      r.schemaVersion !== "BoundSelectionUseReceipt@2" ||
      r.physicalId !== ref.physicalId ||
      r.definitionId !== ref.definitionId ||
      r.programHash !== p.programHash
    )
      throw Error("Missing bound modal selection receipt");
    const { receiptHash, ...body } = r;
    if (hash(body) !== receiptHash) throw Error("Detached modal payment or mode receipt");
    if (
      ["hand", "library", "battlefield", "graveyard", "exile", "command"].some((zone) =>
        state[zone as "hand"].includes(ref.physicalId),
      )
    )
      throw Error("Resolving modal source duplicated in a zone");
    return { p, r };
  }
  function beginUse(
    initial: ModalSelectionState,
    ref: UseRef & { buyback: boolean; modalChoice?: ModalSelectionChoice },
  ) {
    if (Object.keys(initial.modalSelectionReceipts ?? {}).length)
      throw Error("A modal spell is already resolving");
    const p = program(initial, ref);
    if (p.schemaVersion === "BoundSelectionAccessProgram@1") {
      if (ref.modalChoice) throw Error("Fixed source cannot consume modal choices");
      return fixed.beginUse(initial, ref);
    }
    validatePhysicalAccessState(basic, initial);
    if (Object.keys(initial.selectionUseReceipts ?? {}).length)
      throw Error("A selection spell is already resolving");
    const choice = ref.modalChoice;
    if (
      !choice ||
      !Number.isSafeInteger(choice.chosenX) ||
      choice.chosenX < 0 ||
      choice.beneficiary !== "you" ||
      !Array.isArray(choice.graveyardTargets) ||
      !Array.isArray(choice.selectedOptionLines) ||
      choice.selectedOptionLines.length !== 2 ||
      new Set(choice.selectedOptionLines).size !== 2 ||
      hash([...choice.selectedOptionLines].sort((a, b) => a - b)) !==
        hash(p.modal.selectedOptionLines) ||
      ref.buyback
    )
      throw Error("Missing or invalid explicit X, modes or targets");
    if (
      new Set(choice.graveyardTargets).size !== choice.graveyardTargets.length ||
      choice.graveyardTargets.length > choice.chosenX ||
      choice.graveyardTargets.some((id) => !initial.graveyard.includes(id))
    )
      throw Error("Invalid graveyard targets for the chosen X");
    if (
      choice.graveyardTargets.some(
        (id) =>
          basic.cardFacts.find(
            (f) => f.oracleId === initial.cards.find((c) => c.physicalId === id)!.oracleId,
          )!.zone === "command",
      )
    )
      throw Error("Commander graveyard exile requires an explicit command-zone lifecycle policy");
    if (!initial.hand.includes(ref.physicalId) || (initial.phase === "response" && !p.canRespond))
      return { transitions: [] as Array<{ state: ModalSelectionState }> };
    const costStrings = [p.printedManaCost.replace("{X}", "{" + choice.chosenX + "}")],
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
        const body: Omit<ModalReceipt, "receiptHash"> = {
          schemaVersion: "BoundSelectionUseReceipt@2",
          programHash: p.programHash,
          physicalId: ref.physicalId,
          definitionId: ref.definitionId,
          choice: structuredClone(choice),
          nextInstruction: 0,
          costStrings,
          paymentMana: payment.mana,
          paymentLife: payment.life,
          failedMandatoryDraw: false,
        };
        next.modalSelectionReceipts = { [ref.physicalId]: { ...body, receiptHash: hash(body) } };
        return { state: next };
      }),
    };
  }
  function resolutionSteps(state: ModalSelectionState, ref: UseRef) {
    const p = program(state, ref);
    if (p.schemaVersion === "BoundSelectionAccessProgram@1") return p.instructions;
    const { r } = pending(state, ref);
    return p.instructions.map((step) => ({
      ...step,
      count: step.count === "X" ? r.choice.chosenX : step.count,
    }));
  }
  function applyKnownStep(
    initial: ModalSelectionState,
    ref: UseRef,
    index: number,
    choice: { knownTopCount: number; top?: string[]; moved?: string[]; shuffle?: boolean },
  ) {
    if (program(initial, ref).schemaVersion === "BoundSelectionAccessProgram@1")
      return fixed.applyKnownStep(initial, ref, index, choice);
    const { r } = pending(initial, ref),
      step = resolutionSteps(initial, ref)[index];
    if (!step || index !== r.nextInstruction)
      throw Error("Modal step order differs from its declared program");
    const next = structuredClone(initial);
    let top = choice.knownTopCount,
      lost = r.failedMandatoryDraw;
    selectionLibraryView(next, top);
    if (step.operation === "exile-graveyard-targets") {
      const legal = r.choice.graveyardTargets.filter((id) => next.graveyard.includes(id));
      next.graveyard = next.graveyard.filter((id) => !legal.includes(id));
      next.exile.push(...legal);
    } else if (step.operation === "scry") {
      const count = Math.min(step.count, next.library.length),
        observed = next.library.slice(0, count),
        kept = choice.top ?? [],
        moved = choice.moved ?? [];
      if (top < count || observed.some((id) => !next.knownPhysicalIds.includes(id)))
        throw Error("Modal selection requires actual observations");
      if (
        new Set([...kept, ...moved]).size !== count ||
        kept.length + moved.length !== count ||
        [...kept, ...moved].some((id) => !observed.includes(id))
      )
        throw Error("Invalid modal observed partition");
      next.library = [...kept, ...next.library.slice(count), ...moved];
      next.selectionBottomPhysicalIds = [
        ...(next.selectionBottomPhysicalIds ?? []).filter((id) => !observed.includes(id)),
        ...moved,
      ];
      top = top - count + kept.length;
    } else if (step.operation === "draw") {
      const normalized = normalizeSelectionLibraryKnowledge(next, top);
      top = normalized.knownTopCount;
      Object.assign(next, normalized.state);
      const count = Math.min(step.count, next.library.length);
      if (top < count) throw Error("Modal draw needs actual observations");
      next.hand.push(...next.library.splice(0, count));
      top -= count;
      lost = lost || count < step.count;
    } else throw Error("Unknown materialized modal instruction");
    const { receiptHash: _old, ...old } = r,
      body = { ...old, nextInstruction: index + 1, failedMandatoryDraw: lost };
    next.modalSelectionReceipts![ref.physicalId] = { ...body, receiptHash: hash(body) };
    return { state: next, knownTopCount: top, lost };
  }
  function finishUse(initial: ModalSelectionState, ref: UseRef) {
    if (program(initial, ref).schemaVersion === "BoundSelectionAccessProgram@1")
      return { ...fixed.finishUse(initial, ref), lost: false };
    const { p, r } = pending(initial, ref);
    if (r.nextInstruction !== p.instructions.length) throw Error("Modal program is not complete");
    const next = structuredClone(initial);
    delete next.modalSelectionReceipts![ref.physicalId];
    next.graveyard.push(ref.physicalId);
    validatePhysicalAccessState(basic, next);
    return { state: next, lost: r.failedMandatoryDraw };
  }
  return {
    programs: [...programs.values()].map((p) => structuredClone(p)),
    beginUse,
    resolutionSteps,
    applyKnownStep,
    finishUse,
    libraryView: selectionLibraryView,
  };
}
