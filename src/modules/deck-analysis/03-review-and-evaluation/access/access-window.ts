import { createHash } from "node:crypto";
import { createWorkflowContentHash as hash, stableWorkflowJson } from "@/lib/workflow/content-hash";
import {
  matchesSelectorOnCard,
  type SelectorAst,
} from "@/modules/data-foundation/semantics/selector-evaluator";
import type { BasicAnalysisHandoffV9 } from "../../01-basic-analysis/basic-v2";
import {
  payWindowCosts,
  validateWindowCostExpressions,
  WINDOW_STATE_POLICY,
  type PlanWindowState,
} from "../kernel/plan-window-state";
import type { ManaWindowState } from "./mana-window";
import { bindAccessSource } from "../../01-basic-analysis/source-binding";
import { isNonrestrictingSearchQualifier } from "../../01-basic-analysis/roles/search-pool-interpretation";

type Basic = Pick<BasicAnalysisHandoffV9, "cardFacts"> & {
  intrinsicCapabilities: Pick<BasicAnalysisHandoffV9["intrinsicCapabilities"], "cards">;
};
export type AccessWindowState = Pick<PlanWindowState, "mana" | "life"> & {
  cards: Array<{ physicalId: string; oracleId: string }>;
  hand: string[];
  library: string[];
  battlefield: string[];
  graveyard: string[];
  exile: string[];
  command: string[];
  knownPhysicalIds: string[];
  phase: "main" | "response";
};
const zones = ["hand", "library", "battlefield", "graveyard", "exile", "command"] as const;
class UnsupportedAccess extends Error {}
/** Source relations refer to an object instance, not every copy of its Oracle. */
export function matchesAccessHandChoice(
  selector: SelectorAst,
  target: Basic["cardFacts"][number],
  context: {
    sourceOracleId: string;
    sourcePhysicalId: string;
    targetPhysicalId: string;
  },
) {
  const anyOf = selector.anyOf.flatMap((branch) => {
    const allOf: SelectorAst["anyOf"][number]["allOf"] = [];
    for (const predicate of branch.allOf) {
      if (predicate.kind !== "source-relation") {
        allOf.push(predicate);
        continue;
      }
      if (predicate.value === "source" || predicate.value === "other-than-source") {
        const equal = context.sourcePhysicalId === context.targetPhysicalId;
        if (predicate.value === "source" ? !equal : equal) return [];
      } else allOf.push({ kind: "unresolved-access-object-reference" });
    }
    return [{ allOf }];
  });
  return anyOf.length
    ? matchesSelectorOnCard({ anyOf }, target, {
        sourceOracleId: context.sourceOracleId,
        zone: "hand",
      })
    : false;
}
function requirePhysicalState(
  basic: Pick<Basic, "cardFacts">,
  state: AccessWindowState,
  resolvingStackPhysicalIds: readonly string[] = [],
) {
  if (!["main", "response"].includes(state.phase))
    throw new Error("Invalid access window timing phase");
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
    ["{0}"],
  );
  const facts = new Map(basic.cardFacts.map((fact) => [fact.oracleId, fact]));
  const cards = new Map(state.cards.map((card) => [card.physicalId, card.oracleId]));
  const located = [...zones.flatMap((zone) => state[zone]), ...resolvingStackPhysicalIds];
  if (
    facts.size !== basic.cardFacts.length ||
    cards.size !== state.cards.length ||
    new Set(located).size !== located.length ||
    located.length !== cards.size ||
    located.some((id) => !cards.has(id)) ||
    state.cards.some((card) => !card.physicalId || !facts.has(card.oracleId)) ||
    new Set(state.knownPhysicalIds).size !== state.knownPhysicalIds.length ||
    state.knownPhysicalIds.some((id) => !cards.has(id))
  )
    throw new Error("Invalid physical access window population");
  for (const fact of facts.values()) {
    if (state.cards.filter((card) => card.oracleId === fact.oracleId).length !== fact.quantity) {
      throw new Error("Physical access window must account for every declared copy");
    }
  }
  return { facts, cards };
}
export { requirePhysicalState as validatePhysicalAccessState };

export const BOUND_CONVOKE_PAYMENT_POLICY = Object.freeze({
  version: "BoundConvokePaymentPolicy@1",
  scope: "selected-casting-cost-only",
  creatureColors: "declared-current-face-without-unmodeled-color-effects",
  consumption: "one-untapped-controlled-physical-creature-per-symbol",
  readiness: "convoke-is-not-a-tap-symbol-activation-cost",
  rules: ["107.3a", "601.2b", "601.2h", "702.51a", "702.51b"],
});

/** Commit a selected convoke payment, leaving spell and resolution handling to
 * its caller. This does not find a card, put a body into play, resolve a spell,
 * or assert that an entire tutor route is ready. The returned physical taps
 * must be retained by that caller alongside the remaining mana. */
export function executeBoundConvokePayment(
  basic: Basic,
  initial: ManaWindowState,
  ref: { physicalId: string; definitionId: string },
  choice: {
    chosenX: number;
    convokePayments: Array<{
      physicalId: string;
      paysFor: "generic" | "W" | "U" | "B" | "R" | "G";
    }>;
  },
) {
  const { facts, cards } = requirePhysicalState(basic, initial),
    oracleId = cards.get(ref.physicalId);
  if (!oracleId) throw new Error("Unknown convoke casting source identity");
  if (
    !Number.isSafeInteger(choice.chosenX) ||
    choice.chosenX < 0 ||
    !Array.isArray(choice.convokePayments)
  )
    throw new Error("Invalid selected X or physical convoke payment");
  if (
    !Number.isSafeInteger(initial.turn) ||
    initial.turn < 1 ||
    Object.keys(initial.permanents).length !== initial.battlefield.length ||
    Object.keys(initial.permanents).some((id) => !initial.battlefield.includes(id)) ||
    initial.battlefield.some((id) => {
      const row = initial.permanents[id];
      return (
        !row ||
        !Number.isSafeInteger(row.faceIndex) ||
        !facts.get(cards.get(id)!)?.faces.some((face) => face.faceIndex === row.faceIndex) ||
        typeof row.tapped !== "boolean" ||
        !Number.isSafeInteger(row.enteredTurn) ||
        !Number.isSafeInteger(row.controllerSinceTurn) ||
        row.enteredTurn < 1 ||
        row.enteredTurn > row.controllerSinceTurn ||
        row.controllerSinceTurn > initial.turn
      );
    })
  )
    throw new Error("Invalid physical convoke permanent state");
  type Transition = { state: ManaWindowState; programHash: string; evidenceIds: string[] };
  const transitions: Transition[] = [],
    result = (unsupported = false, reason: string | null = null) => ({
      schemaVersion: "BoundConvokePayment@1" as const,
      visibility: "internal" as const,
      scope: BOUND_CONVOKE_PAYMENT_POLICY.scope,
      policyVersion: BOUND_CONVOKE_PAYMENT_POLICY.version,
      inputHash: hash({ basic, initial, ref, choice, policy: BOUND_CONVOKE_PAYMENT_POLICY }),
      resolvesSpell: false as const,
      transitions,
      unsupported,
      reason,
      assumptions: [
        "Printed current-face colors and types; no supplied cost modifiers, control changes or replacement effects.",
        "Caller commits the casting source, resolves all effects and retains these physical taps before using any later resource.",
      ],
    });
  const { card, fact, source, bind } = bindAccessSource(basic, {
    oracleId,
    definitionId: ref.definitionId,
  });
  try {
    if (
      source.ability.kind !== "spell" ||
      fact.faces.length !== 1 ||
      !source.face.manaCost ||
      !source.face.cardTypes.some((type) => ["Instant", "Sorcery"].includes(type))
    )
      throw new UnsupportedAccess(
        "Convoke payment requires a bound hand-cast instant or sorcery face",
      );
    const evidenceIds = new Set<string>(),
      covered = new Set<number>();
    let convokeCount = 0;
    for (const [index, ability] of card.profile.abilities.entries()) {
      const bound = bind("/abilities/" + index);
      if (ability.origin.faceIndex !== source.face.faceIndex)
        throw new UnsupportedAccess("Convoke cost has an unselected face ability");
      for (const lineIndex of ability.origin.lineIndexes) {
        const line = source.face.abilityLines.find((line) => line.lineIndex === lineIndex)!;
        if (line.evidence.sourceId !== fact.oracleId || line.evidence.excerpt !== line.text)
          throw new Error("Detached convoke source evidence");
        covered.add(lineIndex);
        evidenceIds.add(line.evidence.evidenceId);
      }
      if (ability.kind === "spell") {
        if (
          ability.instructions.some((instruction) =>
            ["additional-cost", "alternative-cost", "cost-modification"].includes(
              "operation" in instruction ? instruction.operation : instruction.kind,
            ),
          )
        )
          throw new UnsupportedAccess(
            "Convoke payment does not cover another declared casting cost",
          );
        continue;
      }
      if (
        ability.kind !== "static" ||
        !("instructions" in ability) ||
        ability.instructions.length !== 1 ||
        ability.instructions[0].operation !== "keyword" ||
        !("keyword" in ability.instructions[0]) ||
        ability.instructions[0].keyword.toLowerCase() !== "convoke" ||
        ability.conditions.length ||
        ability.functionScope.kind !== "zones" ||
        ability.functionScope.zones.length !== 1 ||
        ability.functionScope.zones[0] !== "stack" ||
        ability.origin.lineIndexes.length !== 1 ||
        !/^Convoke(?: \([^\n]*\))?\.?$/i.test(
          bound.face.abilityLines.find((line) => line.lineIndex === ability.origin.lineIndexes[0])!
            .text,
        )
      )
        throw new UnsupportedAccess(
          "Convoke payment has another casting requirement or unmodeled static effect",
        );
      convokeCount++;
    }
    if (convokeCount !== 1 || source.face.abilityLines.some((line) => !covered.has(line.lineIndex)))
      throw new UnsupportedAccess("Convoke cost needs complete bound printed ability coverage");
    if (
      !initial.hand.includes(ref.physicalId) ||
      (initial.phase === "response" && !source.face.cardTypes.includes("Instant"))
    )
      return result();
    const symbols: string[] = source.face.manaCost.match(/\{[^}]+\}/g) ?? [];
    if (
      symbols.join("") !== source.face.manaCost ||
      symbols.some((symbol) => !/^\{(?:\d+|X|[WUBRGC])\}$/.test(symbol)) ||
      (!symbols.includes("{X}") && choice.chosenX !== 0)
    )
      throw new UnsupportedAccess("Convoke cost needs fixed pips and explicitly chosen X");
    let generic = 0;
    const colors = { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 };
    for (const symbol of symbols) {
      const token = symbol.slice(1, -1);
      if (token === "X") generic += choice.chosenX;
      else if (/^\d+$/.test(token)) generic += Number(token);
      else colors[token as keyof typeof colors]++;
      if (!Number.isSafeInteger(generic))
        throw new Error("Chosen convoke cost exceeds exact integer support");
    }
    const tapped = new Set<string>();
    for (const payment of choice.convokePayments) {
      const permanent = initial.permanents[payment.physicalId],
        face = facts
          .get(cards.get(payment.physicalId)!)
          ?.faces.find((face) => face.faceIndex === permanent?.faceIndex);
      if (
        tapped.has(payment.physicalId) ||
        !initial.battlefield.includes(payment.physicalId) ||
        !permanent ||
        permanent.tapped ||
        !face?.cardTypes.includes("Creature")
      )
        return result();
      if (payment.paysFor === "generic") {
        if (!generic) return result();
        generic--;
      } else if (
        !["W", "U", "B", "R", "G"].includes(payment.paysFor) ||
        !face.colors.includes(payment.paysFor) ||
        !colors[payment.paysFor]
      )
        return result();
      else colors[payment.paysFor]--;
      tapped.add(payment.physicalId);
    }
    const remainingCost =
      "{" +
      generic +
      "}" +
      Object.entries(colors)
        .map(([color, count]) => ("{" + color + "}").repeat(count))
        .join("");
    const program = {
      schemaVersion: "BoundConvokePaymentProgram@1",
      policy: BOUND_CONVOKE_PAYMENT_POLICY,
      oracleId,
      definitionId: ref.definitionId,
      faceIndex: source.face.faceIndex,
      profileHash: card.profileHash,
      printedManaCost: source.face.manaCost,
      evidenceIds: [...evidenceIds].sort(),
    };
    for (const paid of payWindowCosts(
      {
        hand: {},
        battlefield: {},
        graveyard: {},
        command: {},
        tapped: {},
        mana: initial.mana,
        life: initial.life,
      },
      [remainingCost],
    )) {
      const next = structuredClone(initial);
      next.mana = paid.mana;
      next.life = paid.life;
      for (const physicalId of tapped) next.permanents[physicalId].tapped = true;
      requirePhysicalState(basic, next);
      transitions.push({
        state: next,
        programHash: hash(program),
        evidenceIds: program.evidenceIds,
      });
    }
    return result(
      false,
      transitions.length ? null : "Shared physical convoke and mana cannot pay the selected cost",
    );
  } catch (error) {
    if (error instanceof UnsupportedAccess) return result(true, error.message);
    throw error;
  }
}

/** Evaluate fixed source-bound uses on the SAME state, never multiplying
 * marginal successes or spending the initial pool again for a later spell. */
export function executeBoundAccessSequence(
  basic: Basic,
  initial: AccessWindowState,
  uses: Array<{
    ref: Parameters<typeof executeBoundAccessSpell>[2];
    choices: Record<string, string[]>;
  }>,
) {
  requirePhysicalState(basic, initial);
  if (uses.length > initial.cards.length)
    throw new Error("Access sequence exceeds its physical source budget");
  type Transition = ReturnType<typeof executeBoundAccessSpell>["transitions"][number];
  const initiallyKnown = new Set([
    ...initial.knownPhysicalIds,
    ...initial.hand,
    ...initial.battlefield,
    ...initial.graveyard,
  ]);
  let frontier: Transition[] = [
    { state: structuredClone(initial), trace: [], handNet: 0, newDistinctObservations: 0 },
  ];
  const assumptions = new Set<string>();
  for (const use of uses) {
    const next = new Map<string, Transition>();
    for (const prior of frontier) {
      const result = executeBoundAccessSpell(basic, prior.state, use.ref, use.choices);
      result.assumptions.forEach((assumption) => assumptions.add(assumption));
      if (result.unsupported)
        return {
          schemaVersion: "BoundAccessSequence@1" as const,
          scope: "ordered-bound-access-sequence" as const,
          transitions: [] as Transition[],
          unsupported: true,
          reason: result.reason,
          assumptions: [...assumptions],
        };
      for (const transition of result.transitions) {
        next.set(hash(transition.state), {
          ...transition,
          trace: [...prior.trace, ...transition.trace],
          handNet: transition.state.hand.length - initial.hand.length,
          newDistinctObservations: transition.state.knownPhysicalIds.filter(
            (id) => !initiallyKnown.has(id),
          ).length,
        });
        if (next.size > WINDOW_STATE_POLICY.maximumPaymentStates)
          throw new Error("Access sequence state budget exceeded");
      }
    }
    frontier = [...next.values()];
    if (!frontier.length) break;
  }
  return {
    schemaVersion: "BoundAccessSequence@1" as const,
    scope: "ordered-bound-access-sequence" as const,
    transitions: frontier,
    unsupported: false,
    reason: frontier.length ? null : "No legal joint access sequence under the declared resources",
    assumptions: [...assumptions],
  };
}

export { bindAccessSource };

/** Compile rule facts once; chance models must consume this same program. */
export function compileBoundAccessProgram(
  basic: Basic,
  ref: { oracleId: string; definitionId: string },
) {
  const { card, source, bind } = bindAccessSource(basic, ref);
  try {
    if (
      source.ability.kind !== "spell" ||
      !source.face.cardTypes.some((type) => type === "Instant" || type === "Sorcery")
    ) {
      throw new UnsupportedAccess("Only a bound instant or sorcery hand-cast program is supported");
    }
    if (!source.face.manaCost)
      throw new UnsupportedAccess("The printed payment is not established");
    const payment = validateWindowCostExpressions([source.face.manaCost]);
    if (!payment.supported) throw new UnsupportedAccess(payment.reason);
    const clauses = card.profile.abilities.flatMap((ability, ai) => {
      if (ability.origin.faceIndex !== source.face.faceIndex) return [];
      if (ability.kind !== "spell") {
        // Flashback supplies a different graveyard mode; it does not change this hand cast.
        if (
          ability.kind === "static" &&
          "instructions" in ability &&
          ability.instructions.every(
            (instruction) =>
              instruction.operation === "keyword" &&
              "keyword" in instruction &&
              String(instruction.keyword) === "flashback",
          )
        )
          return [];
        throw new UnsupportedAccess("Other source abilities need casting and replacement checks");
      }
      if (!("queries" in ability) || !("quantities" in ability) || ability.conditions.length) {
        throw new UnsupportedAccess("Conditional or unbound spell clauses need state");
      }
      const bound = bind("/abilities/" + ai);
      return ability.instructions.map((instruction, ii) => {
        const locator = "/abilities/" + ai + "/instructions/" + ii;
        if (!["draw", "discard", "move-zone"].includes(instruction.operation)) {
          throw new UnsupportedAccess(
            "Additional spell operation needs a transition: " + instruction.operation,
          );
        }
        const quantities = ability.quantities.filter((value) =>
          instruction.quantityKeys.includes(value.quantityKey),
        );
        if (
          quantities.length !== 1 ||
          quantities[0].kind !== "constant" ||
          !Number.isSafeInteger(quantities[0].value) ||
          quantities[0].value < 0
        )
          throw new UnsupportedAccess("Variable access quantity needs state");
        const queries = ability.queries.filter((query) =>
          instruction.queryKeys.includes(query.queryKey),
        );
        const handQueries = queries.filter(
          (query) =>
            query.kind === "objects" &&
            query.location.kind === "zone" &&
            query.location.zone === "hand" &&
            query.perspective === "you" &&
            query.relation === "owned-by",
        );
        const statement = instruction.statement.replace(/\s*\([qv]\d+\)/g, "").trim();
        if (instruction.operation === "draw") {
          if (/\bmay\b|\bif\b|\bunless\b|\bup to\b/i.test(statement))
            throw new UnsupportedAccess(
              "Optional or conditional draw needs its own decision program",
            );
          if (
            queries.length !== 1 ||
            queries[0].kind !== "players" ||
            queries[0].players !== "you"
          ) {
            throw new UnsupportedAccess("Draw beneficiary is not the selected player");
          }
        } else if (
          handQueries.length !== 1 ||
          (handQueries[0].kind === "objects" ? handQueries[0].selection : "") !== "chosen"
        ) {
          throw new UnsupportedAccess("Selection needs an explicit owned hand query");
        }
        const handQuery = handQueries[0];
        if (
          instruction.operation !== "draw" &&
          handQuery?.kind === "objects" &&
          handQuery.qualifier &&
          !/^(?:(?:\d+|one|two|three|four) )?cards? (?:from|in) your hand\.?$/i.test(
            handQuery.qualifier.trim(),
          )
        ) {
          throw new UnsupportedAccess("The hand qualifier needs additional state");
        }
        if (
          instruction.operation === "move-zone" &&
          !/^Put (?:\d+|one|two|three|four) cards? from your hand on top of your library in any order\.$/i.test(
            statement,
          )
        ) {
          throw new UnsupportedAccess("Hand movement destination or ordering needs a transition");
        }
        if (
          instruction.operation === "discard" &&
          !/^(?:Then )?discard (?:\d+|one|two|three|four) cards?\.$/i.test(statement)
        ) {
          throw new UnsupportedAccess("Conditional discard needs a transition");
        }
        return {
          definitionId: bound.binding.definitionId,
          evidenceIds: bound.evidenceIds,
          operation: instruction.operation as "draw" | "discard" | "move-zone",
          locator,
          count: quantities[0].value,
          selector:
            handQueries[0]?.kind === "objects" ? (handQueries[0].objects as SelectorAst) : null,
        };
      });
    });
    if (!clauses.some((clause) => clause.operation === "draw"))
      throw new UnsupportedAccess("No bound draw is supplied");
    return {
      supported: true as const,
      program: {
        schemaVersion: "BoundAccessProgram@1" as const,
        source: {
          oracleId: ref.oracleId,
          definitionId: ref.definitionId,
          profileHash: card.profileHash,
          semanticKey: card.semanticKey,
          faceIndex: source.face.faceIndex,
        },
        printedManaCost: source.face.manaCost,
        canRespond:
          source.face.cardTypes.includes("Instant") ||
          !!source.face.oracleText
            ?.split(/\r?\n/)
            .some((line) => /^Flash(?:\.|\s*\(|$)/i.test(line.trim())),
        instructions: clauses,
      },
    };
  } catch (error) {
    if (error instanceof UnsupportedAccess)
      return { supported: false as const, reason: error.message };
    throw error;
  }
}

/** Resolve a declared ordered window, preserving physical identity and payment.
 * This is a state-transition kernel, not a draw-order distribution or a deck
 * probability. No opposing response or additional continuous effect is supplied. */
export function executeBoundAccessSpell(
  basic: Basic,
  state: AccessWindowState,
  ref: { physicalId: string; definitionId: string },
  choices: Record<string, string[]>,
) {
  const { facts, cards } = requirePhysicalState(basic, state);
  const oracleId = cards.get(ref.physicalId);
  const { source } = bindAccessSource(basic, {
    oracleId: oracleId ?? "",
    definitionId: ref.definitionId,
  });
  const transitions: Array<{
    state: AccessWindowState;
    newDistinctObservations: number;
    handNet: number;
    trace: Array<{
      definitionId: string;
      locator: string;
      evidenceIds: string[];
      operation: string;
      physicalIds: string[];
    }>;
  }> = [];
  const result = (reason: string | null, unsupported = false) => ({
    schemaVersion: "BoundAccessResolution@1" as const,
    scope: "ordered-bound-access-resolution" as const,
    transitions,
    reason,
    unsupported,
    assumptions: [
      "The library order is explicitly supplied, not sampled.",
      "Only the declared printed spell clauses resolve; no replacement effects or additional triggers are supplied.",
    ],
  });
  if (source.ability.kind !== "spell")
    return result("Activation or trigger needs its own source and turn state", true);
  if (!state.hand.includes(ref.physicalId))
    return result("The selected physical spell is not in hand");
  if (!source.face.cardTypes.some((type) => type === "Instant" || type === "Sorcery")) {
    return result("Permanent deployment and entry triggers need a separate transition", true);
  }
  const hasFlash = source.face.oracleText
    ?.split(/\r?\n/)
    .some((line) => /^Flash(?:\.|\s*\(|$)/i.test(line.trim()));
  if (state.phase === "response" && !source.face.cardTypes.includes("Instant") && !hasFlash)
    return result("Sorcery timing is unavailable");
  try {
    const compiled = compileBoundAccessProgram(basic, {
      oracleId: oracleId!,
      definitionId: ref.definitionId,
    });
    if (!compiled.supported) return result(compiled.reason, true);
    const clauses = compiled.program.instructions;
    if (!clauses.some((clause) => clause.operation === "draw"))
      throw new UnsupportedAccess("No bound draw is supplied");
    if (
      Object.keys(choices).some(
        (pointer) =>
          !clauses.some((clause) => clause.locator === pointer && clause.operation !== "draw"),
      )
    ) {
      throw new Error("Unbound access resolution choice");
    }
    if (
      clauses.some(
        (clause) => clause.operation !== "draw" && !Object.hasOwn(choices, clause.locator),
      )
    ) {
      throw new UnsupportedAccess("A resolution choice was not supplied");
    }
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
      [compiled.program.printedManaCost],
    );
    if (!paid.length) return result("The printed payment cannot be made");
    for (const payment of paid) {
      const next = structuredClone(state);
      next.mana = payment.mana;
      next.life = payment.life;
      next.hand = next.hand.filter((id) => id !== ref.physicalId);
      const knownBefore = new Set([
        ...state.knownPhysicalIds,
        ...state.hand,
        ...state.battlefield,
        ...state.graveyard,
      ]);
      const known = new Set(knownBefore);
      const trace: (typeof transitions)[number]["trace"] = [];
      for (const clause of clauses) {
        const operation = clause.operation;
        let selected: string[];
        if (operation === "draw") {
          if (next.library.length < clause.count)
            return result("Drawing from the declared empty library cannot finish this resolution");
          selected = next.library.splice(0, clause.count);
          next.hand.push(...selected);
          selected.forEach((id) => known.add(id));
        } else {
          selected = choices[clause.locator];
          const eligible: string[] = [];
          for (const id of next.hand) {
            const match = matchesAccessHandChoice(clause.selector!, facts.get(cards.get(id)!)!, {
              sourceOracleId: oracleId!,
              sourcePhysicalId: ref.physicalId,
              targetPhysicalId: id,
            });
            if (match === null)
              throw new UnsupportedAccess("The hand selector needs additional state");
            if (match) eligible.push(id);
          }
          const required = Math.min(clause.count, eligible.length);
          if (
            !Array.isArray(selected) ||
            selected.length !== required ||
            new Set(selected).size !== selected.length ||
            selected.some((id) => !next.hand.includes(id))
          )
            return result("The chosen physical hand cards are unavailable");
          if (selected.some((id) => !eligible.includes(id)))
            return result("A chosen hand card does not match its selector");
          next.hand = next.hand.filter((id) => !selected.includes(id));
          if (operation === "discard") next.graveyard.push(...selected);
          else next.library.unshift(...selected);
        }
        trace.push({
          definitionId: clause.definitionId,
          locator: clause.locator,
          evidenceIds: clause.evidenceIds,
          operation,
          physicalIds: [...selected],
        });
      }
      next.graveyard.push(ref.physicalId);
      next.knownPhysicalIds = [...known].sort();
      requirePhysicalState(basic, next);
      transitions.push({
        state: next,
        handNet: next.hand.length - state.hand.length,
        newDistinctObservations: known.size - knownBefore.size,
        trace,
      });
    }
    return result(null);
  } catch (error) {
    if (error instanceof UnsupportedAccess) {
      transitions.length = 0;
      return result(error.message, true);
    }
    throw error;
  }
}

export {
  compileResourceAccessGrantProgram,
  executeResourceAccessGrant,
  executeResourcePermissionSequence,
  executeResourcePermissionSequenceV2,
  createResourcePermissionPolicyKernelFactory,
} from "./resource-permission-window";

export const BOUND_TUTOR_STATE_POLICY = Object.freeze({
  version: "BoundTutorStatePolicy@1",
  scope: "single-bound-hand-cast-search-with-shared-payment",
  search: "actual-library-and-bound-selector",
  unrestrictedFailure: "find-one-if-any-card-remains",
  restrictedFailure: "may-find-none",
  shuffle: "forget-prior-order-keep-found-top-card-outside-shuffle",
  rules: ["701.23a", "701.23b", "701.23d", "701.24b"],
});
export const BOUND_TUTOR_STATE_V2_POLICY = Object.freeze({
  ...BOUND_TUTOR_STATE_POLICY,
  version: "BoundTutorStatePolicy@2",
  printedSelector: "canonical-single-card-quality-must-equal-bound-selector",
  cardinality: "printed-singular-with-consistent-optional-bound-quantity",
  reveal: "same-found-object-before-placement",
  rules: [...BOUND_TUTOR_STATE_POLICY.rules, "701.20a"],
});
export const BOUND_TUTOR_STATE_V3_POLICY = Object.freeze({
  ...BOUND_TUTOR_STATE_V2_POLICY,
  version: "BoundTutorStatePolicy@3",
  qualifier: "source-description-entailed-by-every-printed-selector-branch",
  interpretation: "SearchPoolInterpretation@1",
});
export function compileBoundTutorProgram(
  basic: Basic,
  ref: { oracleId: string; definitionId: string },
) {
  return compileTutorProgram(basic, ref, false);
}
export function compileBoundTutorProgramV2(
  basic: Basic,
  ref: { oracleId: string; definitionId: string },
) {
  return compileTutorProgram(basic, ref, true);
}
export function compileBoundTutorProgramV3(
  basic: Basic,
  ref: { oracleId: string; definitionId: string },
) {
  return compileTutorProgram(basic, ref, true, true);
}
/** Only a printed singular search with a mechanically equivalent selector is
 * admitted. Free-form qualifier text cannot enlarge the target pool. */
function printedTutorSelector(text: string) {
  const match = text.match(
    /^Search your library for (?:a|an) ((?:[A-Za-z]+(?: or [A-Za-z]+)? )?card), /,
  );
  if (!match)
    throw new UnsupportedAccess("Printed single-search clause is outside the bound grammar");
  const quality = match[1].replace(/ card$/, "").replace(/^card$/, ""),
    branches = quality
      ? quality.split(" or ").map((part) => {
          const type = [
            "Artifact",
            "Creature",
            "Enchantment",
            "Instant",
            "Land",
            "Sorcery",
            "Planeswalker",
            "Battle",
          ].find((value) => value.toLowerCase() === part.toLowerCase());
          if (type) return [{ kind: "card-type", operator: "is", value: type }];
          const subtype = [
            "Equipment",
            "Aura",
            "Gate",
            "Plains",
            "Island",
            "Swamp",
            "Mountain",
            "Forest",
          ].find((value) => value.toLowerCase() === part.toLowerCase());
          if (subtype) return [{ kind: "subtype", operator: "is", value: subtype }];
          throw new UnsupportedAccess("Printed tutor quality needs another selector expression");
        })
      : [[]];
  const canonical = (values: Array<Array<unknown>>) =>
    hash(
      values
        .map((branch) => [...new Set(branch.map((predicate) => hash(predicate)))].sort())
        .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
    );
  return {
    prefix: match[0],
    restricted: Boolean(quality),
    matches: (selector: SelectorAst) =>
      canonical(
        selector.anyOf.map((branch) =>
          branch.allOf.filter(
            (predicate) => !(predicate.kind === "object-kind" && predicate.value === "card"),
          ),
        ),
      ) === canonical(branches),
  };
}
function compileTutorProgram(
  basic: Basic,
  ref: { oracleId: string; definitionId: string },
  extended: boolean,
  sourceQualifier = false,
) {
  const { card, fact, source } = bindAccessSource(basic, ref);
  try {
    const ability = source.ability;
    if (
      ability.kind !== "spell" ||
      !("queries" in ability) ||
      !("quantities" in ability) ||
      !("conditions" in ability) ||
      ability.conditions.length ||
      !source.face.manaCost ||
      source.face.hasVariableMana ||
      !source.face.cardTypes.some((type) => type === "Instant" || type === "Sorcery")
    )
      throw new UnsupportedAccess(
        "Tutor source requires a bound, unconditional single hand-cast spell",
      );
    if (
      /\b(?:additional cost|instead of paying|rather than pay)\b/i.test(
        source.face.oracleText ?? "",
      )
    )
      throw new UnsupportedAccess(
        "Tutor additional or alternative casting payment needs a bound resource program",
      );
    if (
      card.profile.abilities.filter((value) => value.origin.faceIndex === source.face.faceIndex)
        .length !== 1
    )
      throw new UnsupportedAccess(
        "Other tutor source abilities require additional casting or resolution state",
      );
    if (ability.functionScope.kind !== "zones" || !ability.functionScope.zones.includes("stack"))
      throw new UnsupportedAccess("Tutor spell scope is outside the stack");
    const supportedPayment = validateWindowCostExpressions([source.face.manaCost]);
    if (!supportedPayment.supported) throw new UnsupportedAccess(supportedPayment.reason);
    if (
      ability.instructions.some(
        (instruction) =>
          ![
            "search",
            "move-zone",
            "shuffle",
            "lose-life",
            ...(extended ? ["reveal-select"] : []),
          ].includes(instruction.operation),
      )
    )
      throw new UnsupportedAccess("Additional tutor effects require a source transition");
    const search = ability.instructions.filter((instruction) => instruction.operation === "search"),
      move = ability.instructions.filter((instruction) => instruction.operation === "move-zone"),
      shuffle = ability.instructions.filter((instruction) => instruction.operation === "shuffle");
    if (search.length !== 1 || move.length !== 1 || shuffle.length !== 1)
      throw new UnsupportedAccess("Tutor needs exactly one search, placement and shuffle");
    const printed = extended ? printedTutorSelector(source.face.oracleText ?? "") : null;
    if (
      !(
        extended
          ? /\bSearch your library for (?:a|an|one|up to one)\b/i
          : /\bSearch your library for (?:a|one)\b/i
      ).test(search[0].statement) ||
      /\bmay\b|\bif\b|\bunless\b/i.test(
        search[0].statement.replace(/\(mandatory if your library contains a card\)/i, ""),
      ) ||
      (!extended && /\bup to\b/i.test(search[0].statement))
    )
      throw new UnsupportedAccess(
        "Optional, conditional or non-controller search needs a separate program",
      );
    const quantities = ability.quantities.filter((value) =>
      search[0].quantityKeys.includes(value.quantityKey),
    );
    const singleQuantity = (value: unknown) => {
      if (!value || typeof value !== "object") return false;
      const quantity = value as {
        kind: string;
        value?: number;
        minimum?: number;
        maximum?: number;
      };
      return quantity.kind === "constant"
        ? quantity.value === 1
        : quantity.kind === "chosen-number" &&
            quantity.minimum === 0 &&
            quantity.maximum === 1 &&
            printed!.restricted;
    };
    if (
      extended
        ? quantities.length !== search[0].quantityKeys.length ||
          quantities.length > 1 ||
          quantities.some((value) => !singleQuantity(value))
        : quantities.length !== 1 || quantities[0].kind !== "constant" || quantities[0].value !== 1
    )
      throw new UnsupportedAccess("Tutor cardinality is outside one-card support");
    const queries = ability.queries.filter(
      (query) => search[0].queryKeys.includes(query.queryKey) && query.kind === "objects",
    );
    if (queries.length !== 1 || queries[0].kind !== "objects")
      throw new UnsupportedAccess("Tutor search selector is ambiguous");
    const query = queries[0];
    if (
      query.location.kind !== "zone" ||
      query.location.zone !== "library" ||
      query.perspective !== "you" ||
      query.relation !== "owned-by" ||
      !(
        query.selection === "chosen" ||
        (extended && printed!.restricted && query.selection === "up-to")
      ) ||
      (query.qualifier &&
        !(
          (sourceQualifier && isNonrestrictingSearchQualifier(query.qualifier, query.objects)) ||
          (extended
            ? /^(?:(?:(?:up to )?one|an?) (?:[a-z]+(?: or [a-z]+)? )?card (?:found while searching|found in|in) your library(?: \((?:mandatory if library is nonempty per CR 701\.23d|CR 701\.23b)\))?|card searched in your library|may fail to find under CR 701\.23b because the search specifies a stated quality \(an? [a-z]+ card\))$/i.test(
                query.qualifier,
              )
            : /^(?:(?:one |a )?card found while searching your library|a card in your library(?: \(mandatory if library is nonempty per CR 701\.23d\))?)$/i.test(
                query.qualifier,
              ))
        ))
    )
      throw new UnsupportedAccess(
        "Tutor search region, chooser or qualifier needs additional state",
      );
    if (printed && !printed.matches(query.objects as SelectorAst))
      throw new UnsupportedAccess("Tutor bound selector differs from the printed search quality");
    if (!move[0].queryKeys.includes(query.queryKey))
      throw new UnsupportedAccess("Tutor placement is not bound to the found card");
    const statements = move[0].statement.replace(/\s*\([qv]\d+\)/g, ""),
      destinations = [
        /\b(?:into|to) your hand\b/i.test(statements) ? ("hand" as const) : null,
        /\binto your graveyard\b/i.test(statements) ? ("graveyard" as const) : null,
        /\btop of your library\b/i.test(statements) ? ("library-top" as const) : null,
      ].filter((value) => value !== null);
    if (destinations.length !== 1)
      throw new UnsupportedAccess("Tutor placement needs a supported single destination");
    const destination = destinations[0],
      searchIndex = ability.instructions.findIndex((instruction) => instruction === search[0]),
      moveIndex = ability.instructions.findIndex((instruction) => instruction === move[0]),
      shuffleIndex = ability.instructions.findIndex((instruction) => instruction === shuffle[0]);
    if (
      searchIndex > moveIndex ||
      searchIndex > shuffleIndex ||
      (destination === "library-top" ? shuffleIndex > moveIndex : moveIndex > shuffleIndex)
    )
      throw new UnsupportedAccess("Tutor clause order needs a separate transition");
    if (!/^(?:Then )?shuffle(?: your library)?\.$/i.test(shuffle[0].statement.trim()))
      throw new UnsupportedAccess("Tutor shuffle has additional conditions or regions");
    if (printed) {
      for (const instruction of ability.instructions.filter((value) =>
        ["search", "reveal-select", "move-zone"].includes(value.operation),
      )) {
        if (
          instruction.quantityKeys.length > 1 ||
          instruction.quantityKeys.some(
            (key) =>
              !singleQuantity(ability.quantities.find((quantity) => quantity.quantityKey === key)),
          )
        )
          throw new UnsupportedAccess(
            "Tutor found-object quantity contradicts the printed singular search",
          );
      }
      const tail = (source.face.oracleText ?? "")
        .slice(printed.prefix.length)
        .replace(/ You lose \d+ life\.$/, "");
      const reveals = ability.instructions.filter(
          (instruction) => instruction.operation === "reveal-select",
        ),
        printedReveal = /^reveal (?:it|that card), /i.test(tail);
      if (
        reveals.some(
          (instruction) =>
            !/^Reveal (?:it|that card|the (?:found|searched|revealed)(?: [A-Za-z]+)? card)\.$/i.test(
              instruction.statement,
            ) ||
            !instruction.queryKeys.includes(query.queryKey) ||
            instruction.queryKeys.some((key) => key !== query.queryKey) ||
            ability.instructions.findIndex((value) => value.clauseKey === instruction.clauseKey) <
              searchIndex ||
            ability.instructions.findIndex((value) => value.clauseKey === instruction.clauseKey) >
              moveIndex,
        ) ||
        printedReveal !== Boolean(reveals.length || /\breveal it\b/i.test(search[0].statement))
      )
        throw new UnsupportedAccess(
          "Tutor reveal is not fully bound to the found object and printed clause",
        );
      const placement = tail.replace(/^reveal (?:it|that card), /i, "");
      const pattern =
        destination === "hand"
          ? /^put (?:that card|it) into your hand, then shuffle\.$/i
          : destination === "graveyard"
            ? /^put (?:that card|it) into your graveyard, then shuffle\.$/i
            : /^then shuffle and put (?:that card|the card|it) on top\.$/i;
      if (!pattern.test(placement))
        throw new UnsupportedAccess(
          "Printed tutor placement or additional effects differ from the selected program",
        );
    }
    let lifeLoss = 0;
    for (const instruction of ability.instructions.filter(
      (instruction) => instruction.operation === "lose-life",
    )) {
      if (!/^You lose \d+ life\.$/i.test(instruction.statement.trim()))
        throw new UnsupportedAccess("Tutor life loss needs a controller-bound fixed quantity");
      const values = ability.quantities.filter((value) =>
        instruction.quantityKeys.includes(value.quantityKey),
      );
      if (
        values.length !== 1 ||
        values[0].kind !== "constant" ||
        !Number.isSafeInteger(values[0].value) ||
        values[0].value < 0
      )
        throw new UnsupportedAccess("Tutor life loss is unquantified");
      const printedLoss = Number(instruction.statement.match(/^You lose (\d+) life\.$/i)![1]);
      if (values[0].value !== printedLoss)
        throw new UnsupportedAccess("Tutor life quantity contradicts the bound printed clause");
      lifeLoss += values[0].value;
    }
    const printedLifeClauses = [
      ...(source.face.oracleText ?? "").matchAll(/\bYou lose (\d+) life\./gi),
    ];
    if (printedLifeClauses.reduce((sum, match) => sum + Number(match[1]), 0) !== lifeLoss)
      throw new UnsupportedAccess(
        "Tutor printed life-loss coverage differs from its selected program",
      );
    if (
      query.objects.anyOf.some((branch) =>
        branch.allOf.some((predicate) => predicate.kind === "source-relation"),
      )
    )
      throw new UnsupportedAccess(
        "Tutor source-object relationships require explicit physical selector support",
      );
    const candidateOracleIds = basic.cardFacts
      .flatMap((target) => {
        const matches = matchesSelectorOnCard(query.objects as SelectorAst, target, {
          sourceOracleId: fact.oracleId,
          zone: "library",
        });
        if (matches === null)
          throw new UnsupportedAccess(
            "Tutor target selector requires state outside the current library model",
          );
        return matches ? [target.oracleId] : [];
      })
      .sort();
    const restricted = !query.objects.anyOf.some((branch) =>
      branch.allOf.every(
        (predicate) => predicate.kind === "object-kind" && predicate.value === "card",
      ),
    );
    if (
      restricted &&
      /^Search your library for (?:a|one) card(?: \(mandatory if your library contains a card\))?\.$/i.test(
        search[0].statement.trim(),
      )
    )
      throw new UnsupportedAccess(
        "Tutor selector adds a quality absent from its bound search clause",
      );
    const body = {
      schemaVersion: sourceQualifier
        ? ("BoundTutorProgram@3" as const)
        : extended
          ? ("BoundTutorProgram@2" as const)
          : ("BoundTutorProgram@1" as const),
      visibility: "internal" as const,
      policy: sourceQualifier
        ? BOUND_TUTOR_STATE_V3_POLICY
        : extended
          ? BOUND_TUTOR_STATE_V2_POLICY
          : BOUND_TUTOR_STATE_POLICY,
      oracleId: fact.oracleId,
      definitionId: source.binding.definitionId,
      abilityPointer: source.binding.pointer,
      faceIndex: source.face.faceIndex,
      profileHash: card.profileHash,
      populationHash: hash(basic.cardFacts),
      evidenceIds: source.evidenceIds,
      printedManaCost: source.face.manaCost,
      canRespond: source.face.cardTypes.includes("Instant"),
      destination,
      lifeLoss,
      restricted,
      candidateOracleIds,
      instructionLocators: ability.instructions.map(
        (_, index) => source.binding.pointer + "/instructions/" + index,
      ),
    };
    return { supported: true as const, program: { ...body, programHash: hash(body) } };
  } catch (error) {
    if (error instanceof UnsupportedAccess)
      return { supported: false as const, reason: error.message };
    throw error;
  }
}

/** Atomic selected resolution. A surrounding distribution must use returned
 * knownTopCount after the shuffle rather than retaining prior library order. */
export function executeBoundTutorUse(
  basic: Basic,
  state: AccessWindowState,
  ref: { physicalId: string; definitionId: string },
  targetPhysicalId: string | null,
) {
  return executeTutorUse(basic, state, ref, targetPhysicalId, false);
}
export function executeBoundTutorUseV2(
  basic: Basic,
  state: AccessWindowState,
  ref: { physicalId: string; definitionId: string },
  targetPhysicalId: string | null,
) {
  return executeTutorUse(basic, state, ref, targetPhysicalId, true);
}
export function executeBoundTutorUseV3(
  basic: Basic,
  state: AccessWindowState,
  ref: { physicalId: string; definitionId: string },
  targetPhysicalId: string | null,
) {
  return executeTutorUse(basic, state, ref, targetPhysicalId, true, undefined, true);
}
/** Prepare immutable source facts and the canonical hash prefix once. The
 * remaining live state and references are still validated for every use. */
export function createBoundTutorExecutorV2(
  input: Basic,
  refs: Array<{ oracleId: string; definitionId: string }>,
) {
  return createTutorExecutor(input, refs, false);
}
export function createBoundTutorExecutorV3(
  input: Basic,
  refs: Array<{ oracleId: string; definitionId: string }>,
) {
  return createTutorExecutor(input, refs, true);
}
function createTutorExecutor(
  input: Basic,
  refs: Array<{ oracleId: string; definitionId: string }>,
  sourceQualifier: boolean,
) {
  const basic = structuredClone(input),
    programs = new Map<string, ReturnType<typeof compileTutorProgram>>();
  for (const ref of refs) {
    const key = JSON.stringify([ref.oracleId, ref.definitionId]);
    if (programs.has(key)) continue;
    const compiled = compileTutorProgram(basic, ref, true, sourceQualifier);
    if (!compiled.supported)
      throw new Error("Unsupported prepared tutor source: " + compiled.reason);
    programs.set(key, compiled);
  }
  // Canonical outer key order is basic, policy, ref, state, targetPhysicalId.
  // Copying the SHA state retains the exact public receipt hash, without
  // reserializing or rehashing the complete immutable card population.
  const prefix = createHash("sha256").update(
    '{"basic":' +
      stableWorkflowJson(basic) +
      ',"policy":' +
      stableWorkflowJson(
        sourceQualifier ? BOUND_TUTOR_STATE_V3_POLICY : BOUND_TUTOR_STATE_V2_POLICY,
      ) +
      ',"ref":',
  );
  const inputHash = (
    state: AccessWindowState,
    ref: { physicalId: string; definitionId: string },
    target: string | null,
  ) =>
    prefix
      .copy()
      .update(stableWorkflowJson(ref))
      .update(',"state":' + stableWorkflowJson(state))
      .update(',"targetPhysicalId":' + stableWorkflowJson(target) + "}")
      .digest("hex");
  return {
    execute(
      state: AccessWindowState,
      ref: { physicalId: string; definitionId: string },
      target: string | null,
    ) {
      const physical = state.cards.find((card) => card.physicalId === ref.physicalId);
      const compiled = physical
        ? programs.get(JSON.stringify([physical.oracleId, ref.definitionId]))
        : null;
      if (!compiled) throw new Error("Undeclared prepared tutor source binding");
      return executeTutorUse(
        basic,
        state,
        ref,
        target,
        true,
        { compiled, inputHash },
        sourceQualifier,
      );
    },
  };
}
function executeTutorUse(
  basic: Basic,
  state: AccessWindowState,
  ref: { physicalId: string; definitionId: string },
  targetPhysicalId: string | null,
  extended: boolean,
  prepared?: {
    compiled: ReturnType<typeof compileTutorProgram>;
    inputHash: (
      state: AccessWindowState,
      ref: { physicalId: string; definitionId: string },
      target: string | null,
    ) => string;
  },
  sourceQualifier = false,
) {
  const { cards } = requirePhysicalState(basic, state),
    oracleId = cards.get(ref.physicalId);
  if (!oracleId) throw new Error("Unknown tutor source physical identity");
  if (targetPhysicalId !== null && !cards.has(targetPhysicalId))
    throw new Error("Unknown tutor target physical identity");
  const compiled =
      prepared?.compiled ??
      compileTutorProgram(
        basic,
        { oracleId, definitionId: ref.definitionId },
        extended,
        sourceQualifier,
      ),
    policy = sourceQualifier
      ? BOUND_TUTOR_STATE_V3_POLICY
      : extended
        ? BOUND_TUTOR_STATE_V2_POLICY
        : BOUND_TUTOR_STATE_POLICY;
  const transitions: Array<{
    state: AccessWindowState;
    knownTopCount: number;
    handNet: number;
    programHash: string;
    evidenceIds: string[];
  }> = [];
  const result = (unsupported: boolean, reason: string | null) => ({
    schemaVersion: sourceQualifier
      ? ("BoundTutorResolution@3" as const)
      : extended
        ? ("BoundTutorResolution@2" as const)
        : ("BoundTutorResolution@1" as const),
    visibility: "internal" as const,
    scope: "selected-search-resolution-under-declared-resources" as const,
    policyVersion: policy.version,
    inputHash: prepared
      ? prepared.inputHash(state, ref, targetPhysicalId)
      : hash({ basic, state, ref, targetPhysicalId, policy }),
    transitions,
    unsupported,
    reason,
    assumptions: [
      "Only the bound tutor resolves; no opposing responses, search restrictions, replacement effects or additional triggers are supplied.",
    ],
  });
  if (!compiled.supported) return result(true, compiled.reason);
  const program = compiled.program;
  if (!state.hand.includes(ref.physicalId) || (state.phase === "response" && !program.canRespond))
    return result(false, "Tutor is not available in the declared casting zone or timing");
  const candidates = state.library.filter((id) =>
    program.candidateOracleIds.includes(cards.get(id)!),
  );
  if (
    targetPhysicalId === null
      ? !program.restricted && candidates.length > 0
      : !candidates.includes(targetPhysicalId)
  )
    return result(false, "Tutor choice is not legal in the actual library");
  for (const paid of payWindowCosts(
    {
      hand: {},
      battlefield: {},
      graveyard: {},
      command: {},
      tapped: {},
      mana: state.mana,
      life: state.life,
    },
    [program.printedManaCost],
  )) {
    const next = structuredClone(state);
    next.mana = paid.mana;
    next.life = paid.life - program.lifeLoss;
    if (next.life <= 0) continue;
    next.hand = next.hand.filter((id) => id !== ref.physicalId);
    next.graveyard.push(ref.physicalId);
    if (targetPhysicalId !== null) {
      next.library = next.library.filter((id) => id !== targetPhysicalId);
      if (program.destination === "library-top") next.library.unshift(targetPhysicalId);
      else next[program.destination].push(targetPhysicalId);
      next.knownPhysicalIds = [...new Set([...next.knownPhysicalIds, targetPhysicalId])].sort();
    }
    requirePhysicalState(basic, next);
    transitions.push({
      state: next,
      knownTopCount: program.destination === "library-top" && targetPhysicalId !== null ? 1 : 0,
      handNet: next.hand.length - state.hand.length,
      programHash: program.programHash,
      evidenceIds: [...program.evidenceIds],
    });
  }
  return result(
    false,
    transitions.length ? null : "Shared mana or life cannot complete this tutor resolution",
  );
}

export const BOUND_PERMANENT_TUTOR_POLICY = Object.freeze({
  version: "BoundPermanentTutorPolicy@1",
  scope: "paid-deployment-and-single-bound-entry-or-activated-search",
  payment: "one-physical-state-before-search",
  optionalSearch: "declining-entry-search-does-not-shuffle",
  repeatedUse: "fresh-payment-and-cost-object-each-use",
  rules: [
    "302.6",
    "601.2h",
    "602.1",
    "602.5a",
    "602.5d",
    "603.2",
    "603.2c",
    "701.9a",
    "701.21a",
    "701.20a",
    "701.23a",
    "701.23b",
    "701.23d",
    "701.24b",
    "903.8",
  ],
});
export const BOUND_PERMANENT_TUTOR_V2_POLICY = Object.freeze({
  ...BOUND_PERMANENT_TUTOR_POLICY,
  version: "BoundPermanentTutorPolicy@2",
  qualifiedQuantity: "bound-zero-or-one-found-object",
  conditionalReveal: "same-found-object-only",
  entryCounting: "one-source-entry-event",
});
export type PermanentTutorState = ManaWindowState & { commanderCasts?: Record<string, number> };

export const BOUND_COMPONENT_DEPLOYMENT_POLICY = Object.freeze({
  version: "BoundComponentDeploymentPolicy@1",
  scope: "paid-component-deployment-with-inactive-activated-abilities",
  entry: "native-keywords-or-unconditional-tapped-only",
  casting: "fixed-printed-cost-and-explicit-command-zone-history",
  otherAbilities: "not-activated-by-this-program",
  stateActions: "positive-known-creature-toughness-and-no-unresolved-legend-choice",
  rules: ["302.1", "302.6", "303.4a", "400.7", "601.2f", "601.2h", "704.5f", "704.5j", "903.8"],
});
/** Compile only a body that can remain in play without an unmodeled automatic
 * effect. Activated abilities retain evidence but are not executed here. */
export function compileBoundComponentProgram(
  basic: Basic,
  ref: { oracleId: string; faceIndex: number },
) {
  const fact = basic.cardFacts.find((fact) => fact.oracleId === ref.oracleId),
    card = basic.intrinsicCapabilities.cards.find((card) => card.oracleId === ref.oracleId),
    face = fact?.faces.find((face) => face.faceIndex === ref.faceIndex);
  if (
    !fact ||
    !card ||
    !face ||
    card.profile.oracleId !== fact.oracleId ||
    hash(card.profile) !== card.profileHash
  )
    throw new Error("Invalid component fact/profile binding");
  try {
    if (
      fact.faces.length !== 1 ||
      face.faceIndex !== 0 ||
      !face.cardTypes.some((type) => ["Creature", "Artifact", "Enchantment"].includes(type)) ||
      face.cardTypes.some(
        (type) => !["Creature", "Artifact", "Enchantment", "Kindred"].includes(type),
      ) ||
      face.supertypes.includes("World") ||
      face.subtypes.includes("Aura")
    )
      throw new UnsupportedAccess(
        "Component entry needs a different face, permanent type, state-action or attachment program",
      );
    if (!face.manaCost || !validateWindowCostExpressions([face.manaCost]).supported)
      throw new UnsupportedAccess("Component requires a known fixed printed casting payment");
    if (
      face.cardTypes.includes("Creature") &&
      (!/^-?\d+$/.test(face.toughness ?? "") || Number(face.toughness) <= 0)
    )
      throw new UnsupportedAccess(
        "Component creature needs a known positive base toughness or a state-action program",
      );
    const covered = new Set<number>(),
      evidenceIds: string[] = [],
      inactiveAbilityDefinitionIds: string[] = [],
      keywords = new Set<string>(),
      native = new Set([
        "flying",
        "first strike",
        "double strike",
        "deathtouch",
        "haste",
        "vigilance",
        "trample",
        "reach",
        "menace",
        "lifelink",
        "defender",
        "partner",
      ]),
      normalize = (word: string) => word.toLowerCase().replaceAll("-", " ").trim();
    let entersTapped = false;
    for (const [index, ability] of card.profile.abilities.entries()) {
      if (ability.origin.faceIndex !== face.faceIndex)
        throw new UnsupportedAccess("Component has an unselected face ability");
      const pointer = "/abilities/" + index,
        binding = card.abilities.find((binding) => binding.pointer === pointer);
      if (
        !binding ||
        binding.key !== ability.abilityKey ||
        binding.definitionId !==
          "intrinsic:" +
            hash({
              semanticKey: card.semanticKey,
              profileHash: card.profileHash,
              key: binding.key,
              pointer,
            })
      )
        throw new Error("Invalid component ability identity");
      const lines = ability.origin.lineIndexes.map((index) => {
        const line = face.abilityLines.find((line) => line.lineIndex === index);
        if (!line) throw new Error("Missing component source evidence");
        covered.add(index);
        evidenceIds.push(line.evidence.evidenceId);
        return line.text.trim();
      });
      if (!lines.length) throw new Error("Component ability has no printed evidence");
      if (!("instructions" in ability))
        throw new UnsupportedAccess("Component needs complete instruction grammar");
      if (ability.kind === "activated") {
        if (
          lines.some((line) => !line.includes(":") || /^(?:When|Whenever|At|As|If)\b/i.test(line))
        )
          throw new UnsupportedAccess(
            "Component activation is not corroborated by its printed optional activation",
          );
        inactiveAbilityDefinitionIds.push(binding.definitionId);
        continue;
      }
      if (ability.kind !== "static" || ("conditions" in ability && ability.conditions.length))
        throw new UnsupportedAccess(
          "Component has an unresolved entry, trigger, condition or ongoing rule",
        );
      if (
        ability.instructions.length &&
        ability.instructions.every(
          (instruction) =>
            "operation" in instruction &&
            instruction.operation === "keyword" &&
            "keyword" in instruction &&
            native.has(normalize(instruction.keyword)),
        )
      ) {
        const printed = lines
          .flatMap((line) =>
            line
              .replace(/\([^)]*\)/g, "")
              .replace(/\.$/, "")
              .split(/\s*,\s*|\s+and\s+/),
          )
          .map(normalize);
        if (
          printed.some(
            (keyword) => !native.has(keyword) || !fact.keywords.map(normalize).includes(keyword),
          )
        )
          throw new UnsupportedAccess(
            "Component keyword evidence includes another continuous effect",
          );
        for (const instruction of ability.instructions)
          if ("keyword" in instruction) {
            const keyword = normalize(instruction.keyword);
            if (!printed.includes(keyword))
              throw new UnsupportedAccess(
                "Component keyword differs from the complete printed line",
              );
            keywords.add(keyword);
          }
        continue;
      }
      if (
        ability.instructions.length === 1 &&
        "operation" in ability.instructions[0] &&
        ability.instructions[0].operation === "enter-tapped" &&
        lines.length === 1 &&
        [face.name, "This permanent", "This creature", "This artifact", "This enchantment"].some(
          (subject) =>
            [subject + " enters tapped.", subject + " enters the battlefield tapped."].includes(
              lines[0],
            ),
        )
      ) {
        entersTapped = true;
        continue;
      }
      throw new UnsupportedAccess("Component has an unresolved replacement or continuous effect");
    }
    if (face.abilityLines.some((line) => !covered.has(line.lineIndex)))
      throw new UnsupportedAccess("Component profile does not cover the complete printed face");
    const body = {
      schemaVersion: "BoundComponentProgram@1" as const,
      visibility: "internal" as const,
      policy: BOUND_COMPONENT_DEPLOYMENT_POLICY,
      scope: BOUND_COMPONENT_DEPLOYMENT_POLICY.scope,
      oracleId: fact.oracleId,
      faceIndex: face.faceIndex,
      profileHash: card.profileHash,
      semanticKey: card.semanticKey,
      factHash: hash(fact),
      name: face.name,
      deploymentCost: face.manaCost,
      creature: face.cardTypes.includes("Creature"),
      legendary: face.supertypes.includes("Legendary"),
      haste: keywords.has("haste"),
      entersTapped,
      inactiveAbilityDefinitionIds,
      evidenceIds: [...new Set(evidenceIds)].sort(),
    };
    return { supported: true as const, program: { ...body, programHash: hash(body) } };
  } catch (error) {
    if (error instanceof UnsupportedAccess)
      return { supported: false as const, reason: error.message };
    throw error;
  }
}
type PermanentTutorAction = {
  kind: "deploy" | "activate";
  physicalId: string;
  definitionId: string;
  discardPhysicalId?: string;
};
type PermanentTutorChoice = { targetPhysicalId: string | null; performSearch?: boolean };
function matchesPrintedTutorQuery(text: string, selector: SelectorAst) {
  const cap = text.match(/ with mana value (\d+) or less/),
    withoutCap = cap ? text.replace(cap[0], "") : text;
  const base = printedTutorSelector(withoutCap);
  let valid = true;
  const branches = selector.anyOf.map((branch) => {
    const numeric = branch.allOf.filter((predicate) => predicate.kind === "numeric");
    if (
      cap &&
      (numeric.length !== 1 ||
        numeric.some(
          (predicate) =>
            predicate.kind !== "numeric" ||
            predicate.field !== "mana-value" ||
            predicate.comparison !== "lte" ||
            predicate.value !== Number(cap[1]),
        ))
    )
      valid = false;
    return { allOf: branch.allOf.filter((predicate) => !cap || predicate.kind !== "numeric") };
  });
  return valid && base.matches({ anyOf: branches });
}
export {
  bindAccessSource as bindPhysicalAccessSource,
  matchesPrintedTutorQuery as matchesBoundPrintedTutorQuery,
};
/** A rule-bound permanent source. No virtual spell or rewritten upstream
 * semantic profile is manufactured to bypass the source's real lifecycle. */
export function compileBoundPermanentTutorProgram(
  basic: Basic,
  ref: { oracleId: string; definitionId: string },
) {
  return compilePermanentTutorProgram(basic, ref, false);
}
export function compileBoundPermanentTutorProgramV2(
  basic: Basic,
  ref: { oracleId: string; definitionId: string },
) {
  return compilePermanentTutorProgram(basic, ref, true);
}
function isBoundedSingularQuantity(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false;
  const row = value as {
    quantityKey?: unknown;
    kind?: unknown;
    minimum?: unknown;
    maximum?: unknown;
    statement?: unknown;
  };
  return (
    Object.keys(value).length === 5 &&
    Object.keys(value).every((key) =>
      ["quantityKey", "kind", "minimum", "maximum", "statement"].includes(key),
    ) &&
    row.kind === "chosen-number" &&
    row.minimum === 0 &&
    row.maximum === 1 &&
    typeof row.quantityKey === "string" &&
    row.quantityKey.length > 0 &&
    typeof row.statement === "string" &&
    row.statement.length > 0
  );
}
function compilePermanentTutorProgram(
  basic: Basic,
  ref: { oracleId: string; definitionId: string },
  extended: boolean,
) {
  const { card, fact, source } = bindAccessSource(basic, ref);
  try {
    const ability = source.ability;
    if (
      (ability.kind !== "activated" && ability.kind !== "triggered") ||
      !("queries" in ability) ||
      !("quantities" in ability) ||
      ability.conditions.length ||
      ability.limit.kind !== "none-stated" ||
      fact.faces.length !== 1 ||
      !source.face.manaCost ||
      source.face.hasVariableMana ||
      !source.face.cardTypes.some((type) =>
        ["Artifact", "Creature", "Enchantment"].includes(type),
      ) ||
      ability.functionScope.kind !== "zones" ||
      ability.functionScope.zones.length !== 1 ||
      ability.functionScope.zones[0] !== "battlefield"
    )
      throw new UnsupportedAccess(
        "Permanent tutor source needs one unconditional battlefield entry or activation",
      );
    if (
      card.profile.abilities.length !== 1 ||
      new Set(ability.origin.lineIndexes).size !== source.face.abilityLines.length
    )
      throw new UnsupportedAccess("Permanent tutor needs complete source ability coverage");
    if (!validateWindowCostExpressions([source.face.manaCost]).supported)
      throw new UnsupportedAccess("Permanent tutor deployment cost is unsupported");
    const text = (source.face.oracleText ?? "").replaceAll(source.face.name, "this source");
    let effect: string,
      optionalSearch = false,
      tapSource = false,
      sacrificeSource = false,
      activationTiming: "priority" | "sorcery" = "priority";
    const activationManaCosts: string[] = [],
      costParts: string[] = [],
      discardCandidates: string[] = [];
    const sourceQuery = (key: string) => {
      const query = ability.queries.find((query) => query.queryKey === key);
      return (
        query?.kind === "objects" &&
        query.selection === "source" &&
        query.perspective === "you" &&
        query.relation === "controlled-by" &&
        query.location.kind === "zone" &&
        query.location.zone === "battlefield" &&
        query.objects.anyOf.length > 0 &&
        query.objects.anyOf.every(
          (branch) =>
            branch.allOf.some(
              (predicate) => predicate.kind === "source-relation" && predicate.value === "source",
            ) &&
            branch.allOf.every(
              (predicate) =>
                (predicate.kind === "source-relation" && predicate.value === "source") ||
                (predicate.kind === "card-type" &&
                  predicate.operator === "is" &&
                  source.face.cardTypes.includes(predicate.value)),
            ),
        )
      );
    };
    if (ability.kind === "triggered") {
      const prefix = text.match(
        /^When (?:this creature|this artifact|this enchantment|this permanent|this source) enters(?: the battlefield)?, (you may )?/i,
      );
      if (
        !prefix ||
        ability.events.length !== 1 ||
        ability.events[0].kind !== "zone-change" ||
        !(extended ? ["each-object", "each-event"] : ["each-object"]).includes(
          ability.events[0].countBy,
        ) ||
        ability.events[0].queryKeys.length !== 1 ||
        !sourceQuery(ability.events[0].queryKeys[0]) ||
        !/^When (?:this creature|this artifact|this enchantment|this permanent|this source) enters(?: the battlefield)?\.?$/i.test(
          ability.events[0].statement,
        )
      )
        throw new UnsupportedAccess("Tutor trigger is not exactly this source's battlefield entry");
      optionalSearch = Boolean(prefix[1]);
      effect = text.slice(prefix[0].length);
      effect = effect[0].toUpperCase() + effect.slice(1);
    } else {
      if (
        ability.resolution !== "stack" ||
        !["priority", "sorcery"].includes(ability.activationTiming)
      )
        throw new UnsupportedAccess("Tutor activation needs ordinary priority or sorcery timing");
      activationTiming = ability.activationTiming as "priority" | "sorcery";
      const colon = text.indexOf(": ");
      if (colon < 0) throw new UnsupportedAccess("Tutor printed activation payment is missing");
      costParts.push(...text.slice(0, colon).split(", "));
      effect = text.slice(colon + 2);
      if (activationTiming === "sorcery") {
        if (!effect.endsWith(" Activate only as a sorcery."))
          throw new UnsupportedAccess("Tutor activation timing differs from printed restriction");
        effect = effect.slice(0, -" Activate only as a sorcery.".length);
      }
      const remaining = [...costParts];
      for (const cost of ability.costs) {
        if (cost.kind === "mana") {
          const generic = cost.generic,
            pips = cost.pips;
          if (
            !Number.isSafeInteger(generic) ||
            generic < 0 ||
            Object.values(pips).some((value) => !Number.isSafeInteger(value) || value < 0)
          )
            throw new UnsupportedAccess("Tutor mana payment is not fixed");
          const index = remaining.findIndex((part) => /^(?:\{(?:\d+|[WUBRGC])\})+$/.test(part));
          if (index < 0)
            throw new UnsupportedAccess(
              "Tutor mana payment is absent from printed activation cost",
            );
          let printedGeneric = 0;
          const printedPips = { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 };
          for (const symbol of remaining[index].match(/\{[^}]+\}/g) ?? []) {
            const value = symbol.slice(1, -1);
            if (/^\d+$/.test(value)) printedGeneric += Number(value);
            else printedPips[value as keyof typeof printedPips]++;
          }
          if (printedGeneric !== generic || hash(printedPips) !== hash(pips))
            throw new UnsupportedAccess("Tutor printed mana payment contradicts its bound cost");
          activationManaCosts.push(remaining[index]);
          remaining.splice(index, 1);
        } else if (cost.kind === "tap-source") {
          if (tapSource || !remaining.includes("{T}"))
            throw new UnsupportedAccess("Tutor tap payment is not bound to one printed symbol");
          tapSource = true;
          remaining.splice(remaining.indexOf("{T}"), 1);
        } else if (cost.kind === "sacrifice") {
          const index = remaining.findIndex((part) =>
            /^Sacrifice (?:this (?:artifact|creature|enchantment|permanent|source))$/.test(part),
          );
          if (sacrificeSource || cost.count !== 1 || !sourceQuery(cost.queryKey) || index < 0)
            throw new UnsupportedAccess("Tutor sacrifice must consume this physical source");
          sacrificeSource = true;
          remaining.splice(index, 1);
        } else if (cost.kind === "discard") {
          const index = remaining.findIndex((part) =>
            /^Discard an? (?:[A-Za-z]+ )?card$/.test(part),
          );
          const query = ability.queries.find((query) => query.queryKey === cost.queryKey);
          if (
            discardCandidates.length ||
            cost.count !== 1 ||
            index < 0 ||
            !query ||
            query.kind !== "objects" ||
            query.location.kind !== "zone" ||
            query.location.zone !== "hand" ||
            query.selection !== "chosen" ||
            query.perspective !== "you" ||
            query.relation !== "owned-by" ||
            !matchesPrintedTutorQuery(
              "Search your library for " + remaining[index].slice("Discard ".length) + ", ",
              query.objects as SelectorAst,
            )
          )
            throw new UnsupportedAccess(
              "Tutor discard payment needs one matching card in the actual hand",
            );
          for (const target of basic.cardFacts) {
            const match = matchesSelectorOnCard(query.objects as SelectorAst, target, {
              sourceOracleId: fact.oracleId,
              zone: "hand",
            });
            if (match === null)
              throw new UnsupportedAccess("Tutor discard selector requires additional state");
            if (match) discardCandidates.push(target.oracleId);
          }
          // An empty pool is a known unpayable cost, not a missing cost.
          remaining.splice(index, 1);
        } else throw new UnsupportedAccess("Tutor activation has an unsupported payment kind");
      }
      if (remaining.length || !ability.costs.length)
        throw new UnsupportedAccess("Tutor printed activation payment is not completely covered");
      if (
        !tapSource &&
        !sacrificeSource &&
        !ability.costs.some((cost) => cost.kind === "discard") &&
        activationManaCosts.every((cost) => /^\{0\}$/.test(cost))
      )
        throw new UnsupportedAccess("A free nonconsuming tutor needs a separate cycle policy");
    }
    if (
      !/^Search your library for (?:a|an) (?:(?:[A-Za-z]+(?: or [A-Za-z]+)? )?card)(?: with mana value \d+ or less)?, reveal (?:it|that card), put (?:it|that card) into your hand, then shuffle\.$/i.test(
        effect,
      )
    )
      throw new UnsupportedAccess(
        "Permanent tutor resolution is outside the singular revealed-to-hand grammar",
      );
    const searches = ability.instructions.filter(
        (instruction) => instruction.operation === "search",
      ),
      moves = ability.instructions.filter((instruction) => instruction.operation === "move-zone"),
      shuffles = ability.instructions.filter((instruction) => instruction.operation === "shuffle"),
      reveals = ability.instructions.filter(
        (instruction) => instruction.operation === "reveal-select",
      );
    if (
      searches.length !== 1 ||
      moves.length !== 1 ||
      shuffles.length !== 1 ||
      reveals.length > 1 ||
      ability.instructions.some(
        (instruction) =>
          !["search", "move-zone", "shuffle", "reveal-select"].includes(instruction.operation),
      )
    )
      throw new UnsupportedAccess("Permanent tutor has additional or ambiguous resolution effects");
    const search = searches[0],
      move = moves[0],
      query = ability.queries.filter(
        (query) => search.queryKeys.includes(query.queryKey) && query.kind === "objects",
      );
    if (query.length !== 1 || query[0].kind !== "objects")
      throw new UnsupportedAccess("Permanent tutor search selector is ambiguous");
    const targetQuery = query[0];
    if (
      targetQuery.location.kind !== "zone" ||
      targetQuery.location.zone !== "library" ||
      targetQuery.perspective !== "you" ||
      targetQuery.relation !== "owned-by" ||
      !["chosen", "up-to"].includes(targetQuery.selection) ||
      !matchesPrintedTutorQuery(effect, targetQuery.objects as SelectorAst) ||
      !move.queryKeys.includes(targetQuery.queryKey) ||
      !/^Put (?:it|that card|the (?:found|revealed|searched)(?: [A-Za-z]+)? card) into your hand\.$/i.test(
        move.statement,
      ) ||
      !/^Then shuffle(?: your library)?\.$|^Shuffle your library\.$/i.test(shuffles[0].statement)
    )
      throw new UnsupportedAccess(
        "Permanent tutor target, placement or shuffle differs from its printed resolution",
      );
    if (
      !/^(?:You may )?Search your library for /i.test(search.statement) ||
      Boolean(/^You may /i.test(search.statement)) !== optionalSearch
    )
      throw new UnsupportedAccess("Tutor search optionality differs from the entry trigger");
    const restricted = !targetQuery.objects.anyOf.some((branch) =>
      branch.allOf.every(
        (predicate) => predicate.kind === "object-kind" && predicate.value === "card",
      ),
    );
    const revealText =
      extended && restricted
        ? /^Reveal (?:it|that card|the (?:selected|found|searched|revealed)(?: [A-Za-z]+)? card)(?: if found)?\.$/i
        : /^Reveal (?:it|that card|the (?:selected|found|searched|revealed)(?: [A-Za-z]+)? card)\.$/i;
    const searchIndex = ability.instructions.findIndex(
        (instruction) => instruction.clauseKey === search.clauseKey,
      ),
      moveIndex = ability.instructions.findIndex(
        (instruction) => instruction.clauseKey === move.clauseKey,
      ),
      shuffleIndex = ability.instructions.findIndex(
        (instruction) => instruction.clauseKey === shuffles[0].clauseKey,
      );
    if (
      searchIndex >= moveIndex ||
      moveIndex >= shuffleIndex ||
      !(/\breveal it\b/i.test(search.statement) || reveals.length) ||
      reveals.some(
        (instruction) =>
          !instruction.queryKeys.includes(targetQuery.queryKey) ||
          !revealText.test(instruction.statement) ||
          ability.instructions.findIndex((value) => value.clauseKey === instruction.clauseKey) <
            searchIndex ||
          ability.instructions.findIndex((value) => value.clauseKey === instruction.clauseKey) >
            moveIndex,
      )
    )
      throw new UnsupportedAccess("Permanent tutor causal order or reveal binding is incomplete");
    for (const instruction of [...searches, ...moves, ...reveals])
      for (const key of instruction.quantityKeys) {
        const value = ability.quantities.find((quantity) => quantity.quantityKey === key);
        if (
          !value ||
          !(
            (value.kind === "constant" && value.value === 1) ||
            (extended &&
              restricted &&
              targetQuery.selection === "up-to" &&
              isBoundedSingularQuantity(value))
          )
        )
          throw new UnsupportedAccess(
            "Permanent tutor target quantity contradicts the printed singular search",
          );
      }
    const candidateOracleIds: string[] = [];
    for (const target of basic.cardFacts) {
      const match = matchesSelectorOnCard(targetQuery.objects as SelectorAst, target, {
        sourceOracleId: fact.oracleId,
        zone: "library",
      });
      if (match === null)
        throw new UnsupportedAccess("Permanent tutor target selector requires additional state");
      if (match) candidateOracleIds.push(target.oracleId);
    }
    const body = {
      schemaVersion: extended
        ? ("BoundPermanentTutorProgram@2" as const)
        : ("BoundPermanentTutorProgram@1" as const),
      visibility: "internal" as const,
      policy: extended ? BOUND_PERMANENT_TUTOR_V2_POLICY : BOUND_PERMANENT_TUTOR_POLICY,
      oracleId: fact.oracleId,
      definitionId: source.binding.definitionId,
      abilityPointer: source.binding.pointer,
      faceIndex: source.face.faceIndex,
      profileHash: card.profileHash,
      populationHash: hash(basic.cardFacts),
      evidenceIds: source.evidenceIds,
      sourceMode: ability.kind === "triggered" ? ("entry" as const) : ("activated" as const),
      deploymentCost: source.face.manaCost,
      activationManaCosts,
      tapSource,
      sacrificeSource,
      discardCost:
        ability.kind === "activated" && ability.costs.some((cost) => cost.kind === "discard"),
      discardCandidates: discardCandidates.sort(),
      optionalSearch,
      activationTiming,
      creature: source.face.cardTypes.includes("Creature"),
      haste: fact.keywords.includes("Haste"),
      legendary: source.face.supertypes.includes("Legendary"),
      name: source.face.name,
      destination: "hand" as const,
      restricted,
      candidateOracleIds: candidateOracleIds.sort(),
      instructionLocators: ability.instructions.map(
        (_, index) => source.binding.pointer + "/instructions/" + index,
      ),
    };
    return { supported: true as const, program: { ...body, programHash: hash(body) } };
  } catch (error) {
    if (error instanceof UnsupportedAccess)
      return { supported: false as const, reason: error.message };
    throw error;
  }
}
export function createBoundPermanentTutorExecutor(
  input: Basic,
  refs: Array<{ oracleId: string; definitionId: string }>,
) {
  return createPermanentTutorExecutor(input, refs, false);
}
export function createBoundPermanentTutorExecutorV2(
  input: Basic,
  refs: Array<{ oracleId: string; definitionId: string }>,
) {
  return createPermanentTutorExecutor(input, refs, true);
}
function createPermanentTutorExecutor(
  input: Basic,
  refs: Array<{ oracleId: string; definitionId: string }>,
  extended: boolean,
) {
  const basic = structuredClone(input),
    programs = new Map<
      string,
      Extract<ReturnType<typeof compileBoundPermanentTutorProgram>, { supported: true }>["program"]
    >();
  for (const ref of refs) {
    const compiled = (
      extended ? compileBoundPermanentTutorProgramV2 : compileBoundPermanentTutorProgram
    )(basic, ref);
    if (!compiled.supported) throw new Error("Unsupported permanent tutor: " + compiled.reason);
    programs.set(JSON.stringify([ref.oracleId, ref.definitionId]), compiled.program);
  }
  type Transition = {
    state: PermanentTutorState;
    knownTopCount: number | null;
    programHash: string;
    evidenceIds: string[];
  };
  const result = (
    transitions: Transition[],
    unsupported = false,
    reason: string | null = null,
  ) => ({
    schemaVersion: extended
      ? ("BoundPermanentTutorResolution@2" as const)
      : ("BoundPermanentTutorResolution@1" as const),
    visibility: "internal" as const,
    transitions,
    unsupported,
    reason,
  });
  function prepare(initial: PermanentTutorState, action: PermanentTutorAction) {
    const { cards } = requirePhysicalState(basic, initial),
      oracleId = cards.get(action.physicalId),
      program = programs.get(JSON.stringify([oracleId, action.definitionId]));
    if (!program) throw new Error("Undeclared permanent tutor source binding");
    if (
      !Number.isSafeInteger(initial.turn) ||
      initial.turn < 1 ||
      initial.battlefield.length !== Object.keys(initial.permanents).length ||
      Object.keys(initial.permanents).some((id) => !initial.battlefield.includes(id))
    )
      throw new Error("Invalid permanent tutor readiness state");
    for (const id of initial.battlefield) {
      const row = initial.permanents[id];
      if (
        !row ||
        !Number.isSafeInteger(row.enteredTurn) ||
        !Number.isSafeInteger(row.controllerSinceTurn) ||
        row.enteredTurn < 1 ||
        row.enteredTurn > row.controllerSinceTurn ||
        row.controllerSinceTurn > initial.turn ||
        typeof row.tapped !== "boolean"
      )
        throw new Error("Invalid tutor permanent timing");
    }
    const rows: Array<{
      state: PermanentTutorState;
      search: null | { resolve: (choice: PermanentTutorChoice) => ReturnType<typeof result> };
    }> = [];
    const prepared = (unsupported = false, reason: string | null = null) => ({
      rows,
      unsupported,
      reason,
    });
    const fact = basic.cardFacts.find((card) => card.oracleId === oracleId)!;
    if (
      fact.zone === "command" &&
      (!initial.commanderCasts ||
        !Number.isSafeInteger(initial.commanderCasts[action.physicalId]) ||
        initial.commanderCasts[action.physicalId] < 0)
    )
      return prepared(true, "Commander tutor requires an explicit prior command-zone cast count");
    const permanent = initial.permanents[action.physicalId];
    if (action.kind === "deploy") {
      if (
        initial.phase !== "main" ||
        (!initial.hand.includes(action.physicalId) &&
          !initial.command.includes(action.physicalId)) ||
        action.discardPhysicalId
      )
        return prepared();
      if (
        program.legendary &&
        initial.battlefield.some(
          (id) =>
            basic.cardFacts.find((card) => card.oracleId === cards.get(id))!.faces[
              initial.permanents[id].faceIndex
            ]?.name === program.name,
        )
      )
        return prepared(
          true,
          "Duplicate legendary tutors require an explicit legend-rule transition",
        );
    } else if (
      program.sourceMode !== "activated" ||
      !initial.battlefield.includes(action.physicalId) ||
      !permanent ||
      permanent.faceIndex !== program.faceIndex ||
      (initial.phase === "response" && program.activationTiming !== "priority") ||
      (program.tapSource &&
        (permanent.tapped ||
          (program.creature && !program.haste && permanent.controllerSinceTurn >= initial.turn)))
    )
      return prepared();
    if (
      action.kind === "activate" &&
      (program.discardCost
        ? !action.discardPhysicalId ||
          !initial.hand.includes(action.discardPhysicalId) ||
          !program.discardCandidates.includes(cards.get(action.discardPhysicalId)!)
        : Boolean(action.discardPhysicalId))
    )
      return prepared();
    const costs =
      action.kind === "deploy"
        ? [
            program.deploymentCost,
            ...(initial.command.includes(action.physicalId)
              ? ["{" + 2 * initial.commanderCasts![action.physicalId] + "}"]
              : []),
          ]
        : program.activationManaCosts;
    for (const paid of payWindowCosts(
      {
        hand: {},
        battlefield: {},
        graveyard: {},
        command: {},
        tapped: {},
        mana: initial.mana,
        life: initial.life,
      },
      costs.length ? costs : ["{0}"],
    )) {
      const next = structuredClone(initial);
      next.mana = paid.mana;
      next.life = paid.life;
      if (action.kind === "deploy") {
        const fromCommand = next.command.includes(action.physicalId);
        next.hand = next.hand.filter((id) => id !== action.physicalId);
        next.command = next.command.filter((id) => id !== action.physicalId);
        next.battlefield.push(action.physicalId);
        next.permanents[action.physicalId] = {
          faceIndex: program.faceIndex,
          enteredTurn: next.turn,
          controllerSinceTurn: next.turn,
          tapped: false,
        };
        if (fromCommand) next.commanderCasts![action.physicalId]++;
      } else {
        if (action.discardPhysicalId) {
          next.hand = next.hand.filter((id) => id !== action.discardPhysicalId);
          next.graveyard.push(action.discardPhysicalId);
        }
        if (program.tapSource) next.permanents[action.physicalId].tapped = true;
        if (program.sacrificeSource) {
          next.battlefield = next.battlefield.filter((id) => id !== action.physicalId);
          delete next.permanents[action.physicalId];
          next.graveyard.push(action.physicalId);
        }
      }
      const fixed = structuredClone(next),
        search = action.kind === "activate" || program.sourceMode === "entry";
      rows.push({
        state: structuredClone(next),
        search: search
          ? {
              resolve(choice) {
                if (choice.performSearch === false) {
                  if (!program.optionalSearch || choice.targetPhysicalId !== null)
                    return result([]);
                  return result([
                    {
                      state: structuredClone(fixed),
                      knownTopCount: null,
                      programHash: program.programHash,
                      evidenceIds: [...program.evidenceIds],
                    },
                  ]);
                }
                const eligible = fixed.library.filter((id) =>
                  program.candidateOracleIds.includes(cards.get(id)!),
                );
                if (
                  choice.targetPhysicalId === null
                    ? !program.restricted && eligible.length > 0
                    : !eligible.includes(choice.targetPhysicalId)
                )
                  return result([]);
                const resolved = structuredClone(fixed);
                if (choice.targetPhysicalId !== null) {
                  resolved.library = resolved.library.filter(
                    (id) => id !== choice.targetPhysicalId,
                  );
                  resolved.hand.push(choice.targetPhysicalId);
                  resolved.knownPhysicalIds = [
                    ...new Set([...resolved.knownPhysicalIds, choice.targetPhysicalId]),
                  ].sort();
                }
                requirePhysicalState(basic, resolved);
                return result([
                  {
                    state: resolved,
                    knownTopCount: 0,
                    programHash: program.programHash,
                    evidenceIds: [...program.evidenceIds],
                  },
                ]);
              },
            }
          : null,
      });
    }
    return prepared();
  }
  return {
    prepare,
    execute(
      initial: PermanentTutorState,
      action: PermanentTutorAction,
      choice: PermanentTutorChoice,
    ) {
      const paid = prepare(initial, action);
      if (paid.unsupported) return result([], true, paid.reason);
      return result(
        paid.rows.flatMap((row) =>
          row.search
            ? row.search.resolve(choice).transitions
            : choice.targetPhysicalId !== null
              ? []
              : [
                  {
                    state: row.state,
                    knownTopCount: null,
                    programHash: programs.get(
                      JSON.stringify([
                        initial.cards.find((card) => card.physicalId === action.physicalId)!
                          .oracleId,
                        action.definitionId,
                      ]),
                    )!.programHash,
                    evidenceIds: [],
                  },
                ],
        ),
      );
    },
  };
}
