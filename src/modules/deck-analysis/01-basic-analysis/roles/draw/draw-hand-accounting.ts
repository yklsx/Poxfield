import type { BasicAnalysisHandoffV7 } from "../../basic-v2";

type Fact = BasicAnalysisHandoffV7["cardFacts"][number];
type Card = BasicAnalysisHandoffV7["intrinsicCapabilities"]["cards"][number];
type Ability = Card["profile"]["abilities"][number];
type Query = Extract<Ability, { queries: unknown }>["queries"][number];
type Expense = {
  definitionId: string;
  locator: string;
  evidenceIds: string[];
  kind:
    | "activation-discard"
    | "activation-exile"
    | "additional-cost-discard"
    | "resolution-discard"
    | "resolution-hand-move";
  cards: number | null;
  timing: "cost" | "before-draw" | "after-draw";
  usesSourceCard: boolean;
};

/** Accounting for the declared printed resolution, not the probability of
 * affording it or of resolving through replacements. All sibling references
 * must be explicit additional casting costs on this source face. */
export function projectDrawHandAccounting(
  fact: Fact,
  card: Card,
  abilityIndex: number,
  instructionIndex: number,
) {
  if (fact.oracleId !== card.oracleId) throw new Error("Draw accounting Oracle identity mismatch");
  const ability = card.profile.abilities[abilityIndex];
  if (!ability || !("instructions" in ability)) throw new Error("Missing draw accounting ability");
  if (!ability.instructions[instructionIndex])
    throw new Error("Missing draw accounting instruction");
  const expenses: Expense[] = [];
  const reasons = new Set<string>();
  let conditional = false;
  const isOwnHand = (query: Query) =>
    query.kind === "objects" &&
    query.location.kind === "zone" &&
    query.location.zone === "hand" &&
    ["you", "each-player"].includes(query.perspective) &&
    ["owned-by", "any"].includes(query.relation);
  const constant = (source: Ability, keys: readonly string[]) => {
    const quantities =
      "quantities" in source ? source.quantities.filter((q) => keys.includes(q.quantityKey)) : [];
    return quantities.length === 1 &&
      quantities[0].kind === "constant" &&
      Number.isSafeInteger(quantities[0].value) &&
      quantities[0].value >= 0
      ? quantities[0].value
      : null;
  };
  const origin = (source: Ability, ai: number, locator: string) => {
    const definition = card.abilities.find(
      (binding) => binding.pointer === "/abilities/" + ai && binding.key === source.abilityKey,
    );
    const face = fact.faces.find((face) => face.faceIndex === source.origin.faceIndex);
    if (!definition || !face) throw new Error("Missing hand expense source binding");
    const lines = source.origin.lineIndexes.map((index) => {
      const line = face.abilityLines.find((line) => line.lineIndex === index);
      if (!line) throw new Error("Missing hand expense evidence");
      return line;
    });
    return {
      definitionId: definition.definitionId,
      locator,
      evidenceIds: lines.map((line) => line.evidence.evidenceId),
    };
  };
  if (ability.kind === "activated" && "costs" in ability) {
    for (const [ci, cost] of ability.costs.entries()) {
      if (cost.kind !== "discard" && cost.kind !== "exile") continue;
      const query =
        "queries" in ability
          ? ability.queries.find((query) => query.queryKey === cost.queryKey)
          : null;
      const count =
        "count" in cost &&
        typeof cost.count === "number" &&
        Number.isSafeInteger(cost.count) &&
        cost.count >= 0
          ? cost.count
          : null;
      const ownHand = query && isOwnHand(query);
      // Exiling a battlefield or graveyard object does not spend hand cards.
      if (
        cost.kind === "exile" &&
        query &&
        query.kind === "objects" &&
        query.location.kind === "zone" &&
        query.location.zone !== "hand"
      )
        continue;
      expenses.push({
        ...origin(ability, abilityIndex, "/abilities/" + abilityIndex + "/costs/" + ci),
        kind: cost.kind === "discard" ? "activation-discard" : "activation-exile",
        cards: ownHand ? count : null,
        timing: "cost",
        usesSourceCard: Boolean(query && query.kind === "objects" && query.selection === "source"),
      });
      if (!ownHand || count === null) reasons.add("unquantified-hand-payment");
    }
  }
  const drawCount = card.profile.abilities
    .filter(
      (source) =>
        source.origin.faceIndex === ability.origin.faceIndex &&
        (source === ability || (ability.kind === "spell" && source.kind === "spell")),
    )
    .reduce(
      (sum, source) =>
        sum +
        ("instructions" in source
          ? source.instructions.filter(
              (instruction) =>
                "operation" in instruction &&
                instruction.operation === "draw" &&
                ((source === ability && instruction === ability.instructions[instructionIndex]) ||
                  ("queries" in source &&
                    "queryKeys" in instruction &&
                    source.queries.some(
                      (query) =>
                        instruction.queryKeys.includes(query.queryKey) &&
                        query.kind === "players" &&
                        ["you", "each-player"].includes(query.players),
                    ))),
            ).length
          : 0),
      0,
    );
  if (drawCount > 1) reasons.add("multiple-draw-instructions-need-shared-accounting");
  for (const [ai, source] of card.profile.abilities.entries()) {
    if (!("instructions" in source) || source.origin.faceIndex !== ability.origin.faceIndex)
      continue;
    for (const [ii, instruction] of source.instructions.entries()) {
      const operation = "operation" in instruction ? instruction.operation : instruction.kind;
      const sameCast = ability.kind === "spell" && source.kind === "spell";
      const additional =
        operation === "additional-cost" &&
        ability.kind === "spell" &&
        (source.kind === "static" || sameCast);
      if (ai !== abilityIndex && !additional && !sameCast) continue;
      if (!["discard", "move-zone", "additional-cost"].includes(operation)) continue;
      const statement = "statement" in instruction ? instruction.statement : "";
      const queries =
        "queries" in source && "queryKeys" in instruction
          ? source.queries.filter((query) => instruction.queryKeys.includes(query.queryKey))
          : [];
      const hand = queries.filter(isOwnHand);
      const ownPlayer = queries.some(
        (query) => query.kind === "players" && ["you", "each-player"].includes(query.players),
      );
      if (additional) {
        if (!/\badditional cost\b[^.]*\bcast\b/i.test(statement)) {
          reasons.add("unbound-additional-hand-cost");
          continue;
        }
        if (!/\bdiscard\b/i.test(statement)) {
          // Other extra casting costs also require resources before this draw is accessible.
          reasons.add("nonhand-additional-cost-needs-state");
          continue;
        }
      } else if (operation === "move-zone") {
        if (!hand.length || !/\bfrom (?:your|their|his or her) hand\b/i.test(statement)) continue;
      } else if (!hand.length && !ownPlayer) {
        // An opponent's discard is not a hand expense paid by the drawing player.
        continue;
      }
      if (ai !== abilityIndex && sameCast && "conditions" in source && source.conditions.length) {
        reasons.add("cross-clause-hand-condition-needs-state");
      }
      let count = "quantityKeys" in instruction ? constant(source, instruction.quantityKeys) : null;
      const ambiguous =
        /\beither\b|\bor\b|\bup to\b/i.test(statement) ||
        hand.some((query) => query.kind === "objects" && query.selection === "up-to");
      if (ambiguous) count = null;
      if (
        /\bmay\b|\bif\b/i.test(statement) ||
        ("conditions" in source && source.conditions.some((condition) => condition.kind !== "cost"))
      )
        conditional = true;
      const timing = additional
        ? "cost"
        : ai < abilityIndex || (ai === abilityIndex && ii < instructionIndex)
          ? "before-draw"
          : "after-draw";
      expenses.push({
        ...origin(source, ai, "/abilities/" + ai + "/instructions/" + ii),
        kind: additional
          ? "additional-cost-discard"
          : operation === "discard"
            ? "resolution-discard"
            : "resolution-hand-move",
        cards: count,
        timing,
        usesSourceCard: false,
      });
      if (count === null)
        reasons.add(ambiguous ? "alternative-hand-payment-needs-state" : "variable-hand-expense");
    }
  }
  const total = (rows: Expense[]) =>
    rows.some((row) => row.cards === null) ? null : rows.reduce((sum, row) => sum + row.cards!, 0);
  const activationCardsFromHand = total(
    expenses.filter((row) => row.kind.startsWith("activation-")),
  );
  const additionalCostCardsFromHand = total(
    expenses.filter((row) => row.kind === "additional-cost-discard"),
  );
  const resolutionCardsFromHand = total(expenses.filter((row) => row.timing !== "cost"));
  const before = total(
    expenses.filter((row) => row.timing !== "after-draw" && !row.usesSourceCard),
  );
  const after = total(expenses.filter((row) => row.timing === "after-draw"));
  const drawInstruction = ability.instructions[instructionIndex];
  const cardsDrawn =
    drawInstruction && "quantityKeys" in drawInstruction
      ? constant(ability, drawInstruction.quantityKeys)
      : null;
  const minimumOtherHandCards =
    before !== null && after !== null && cardsDrawn !== null
      ? before + Math.max(0, after - cardsDrawn)
      : null;
  if (conditional && expenses.length) {
    const drawStatement =
      drawInstruction && "statement" in drawInstruction ? drawInstruction.statement : "";
    const conditions =
      "conditions" in ability
        ? ability.conditions.map((condition) => condition.statement).join(" ")
        : "";
    const declared = drawStatement + " " + conditions;
    const positiveDiscardDependency =
      expenses.every((expense) => expense.kind === "resolution-discard") &&
      /\b(?:if you (?:do|discarded)|draw[^.]*only if you discard)\b/i.test(declared) &&
      !/\b(?:don't|do not|didn't|did not|instead)\b/i.test(declared);
    if (!positiveDiscardDependency) reasons.add("conditional-hand-flow-branches-need-state");
  }
  return {
    activationCardsFromHand,
    additionalCostCardsFromHand,
    resolutionCardsFromHand,
    minimumOtherHandCards: reasons.size ? null : minimumOtherHandCards,
    handExpenseRefs: expenses,
    postDrawSelectionDepth: !reasons.size && after !== null && after > 0 ? cardsDrawn : null,
    handAccountingStatus: reasons.size
      ? ("requires-state" as const)
      : conditional && expenses.length
        ? ("conditional-as-printed" as const)
        : ("exact-as-printed" as const),
    handAccountingReasons: [...reasons].sort(),
  };
}
