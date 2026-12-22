import { z } from "zod";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import type { BasicAnalysisHandoffV9 } from "../../01-basic-analysis/basic-v2";
import {
  matchesSelectorOnCard,
  type SelectorAst,
} from "@/modules/data-foundation/semantics/selector-evaluator";

const COLORS = ["W", "U", "B", "R", "G", "C"] as const;
type Color = (typeof COLORS)[number];
type Pool = Record<Color, number>;
type Counts = Record<string, number>;
type Basic = Pick<BasicAnalysisHandoffV9, "cardFacts"> & {
  intrinsicCapabilities: Pick<BasicAnalysisHandoffV9["intrinsicCapabilities"], "cards">;
};
type Fact = Basic["cardFacts"][number];
export type PlanWindowState = {
  hand: Counts;
  battlefield: Counts;
  graveyard: Counts;
  command: Counts;
  tapped: Counts;
  exile?: Counts;
  mana: Pool;
  life: number;
  /** Untapped copies already eligible to pay a tap cost. */
  readyToTap?: Counts;
  protections?: Record<string, Array<{ kind: "hexproof" | "indestructible"; duration: string }>>;
};
export const WINDOW_STATE_POLICY = {
  version: "PlanWindowStatePolicy@2",
  maximumPaymentStates: 256,
  maximumPaymentTransitions: 100_000,
  maximumFrames: 2048,
} as const;
class UnsupportedWindow extends Error {}
const zeroPool = (): Pool => ({ W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 });

type Payment = { generic: number; colored: Pool; life: number };
function paymentOptions(cost: string) {
  const symbols = cost.match(/\{[^}]+\}/g) ?? [];
  if (symbols.join("") !== cost || !symbols.length)
    throw new UnsupportedWindow("Unrecognized mana expression");
  let options: Payment[] = [{ generic: 0, colored: zeroPool(), life: 0 }];
  for (const symbol of symbols) {
    const terms = symbol.slice(1, -1).split("/");
    const choices = terms.map((term) => {
      const value: Payment = { generic: 0, colored: zeroPool(), life: 0 };
      if (/^\d+$/.test(term)) {
        value.generic = Number(term);
        if (!Number.isSafeInteger(value.generic))
          throw new UnsupportedWindow("Mana expression exceeds exact integer support");
      } else if (term === "P") value.life = 2;
      else if (COLORS.includes(term as Color)) value.colored[term as Color] = 1;
      else throw new UnsupportedWindow("Variable or unsupported mana symbol: " + symbol);
      return value;
    });
    options = options.flatMap((old) =>
      choices.map((choice) => ({
        generic: old.generic + choice.generic,
        life: old.life + choice.life,
        colored: Object.fromEntries(
          COLORS.map((color) => [color, old.colored[color] + choice.colored[color]]),
        ) as Pool,
      })),
    );
    if (options.length > WINDOW_STATE_POLICY.maximumPaymentStates)
      throw new Error("Window payment budget exceeded");
  }
  return options;
}

function compileWindowPayments(costs: readonly string[]) {
  let options: Payment[] = [{ generic: 0, colored: zeroPool(), life: 0 }];
  for (const cost of costs) {
    options = options.flatMap((old) =>
      paymentOptions(cost).map((choice) => ({
        generic: old.generic + choice.generic,
        life: old.life + choice.life,
        colored: Object.fromEntries(
          COLORS.map((color) => [color, old.colored[color] + choice.colored[color]]),
        ) as Pool,
      })),
    );
    if (options.length > WINDOW_STATE_POLICY.maximumPaymentStates)
      throw new Error("Window payment budget exceeded");
  }
  return options;
}

/** Validate the same payment grammar without assuming an available pool. */
export function validateWindowCostExpressions(costs: readonly string[]) {
  try {
    compileWindowPayments(costs);
    return { supported: true as const };
  } catch (error) {
    if (error instanceof UnsupportedWindow)
      return { supported: false as const, reason: error.message };
    throw error;
  }
}

/** Necessary mana only: hybrid alternatives and life payments are relaxed.
 * Unrepresentable sums return a conservative zero, never an invented fee. */
export function windowManaPaymentLowerBound(costs: readonly string[]) {
  const totals = compileWindowPayments(costs).map(
    (option) => option.generic + COLORS.reduce((sum, color) => sum + option.colored[color], 0),
  );
  return totals.every(Number.isSafeInteger) ? Math.min(...totals) : 0;
}

/** Exact existence check over the same payment options, without enumerating
 * leftover pools. A positive result does not bypass allocation capacity gates. */
export function compileWindowPaymentCheck(costs: readonly string[]) {
  const options = compileWindowPayments(costs);
  return (state: Pick<PlanWindowState, "mana" | "life">): boolean => {
    if (
      !Number.isSafeInteger(state.life) ||
      state.life < 1 ||
      COLORS.some((color) => !Number.isSafeInteger(state.mana[color]) || state.mana[color] < 0)
    )
      throw new Error("Invalid window resources");
    return options.some(
      (option) =>
        state.life > option.life &&
        COLORS.every((color) => state.mana[color] >= option.colored[color]) &&
        COLORS.reduce((sum, color) => sum + state.mana[color] - option.colored[color], 0) >=
          option.generic,
    );
  };
}

/** Observed-state policy progress only, not a feasibility or optimality claim.
 * Colored obligations are reserved before generic coverage is counted. */
export function compileWindowPaymentProgress(costs: readonly string[]) {
  const options = compileWindowPayments(costs);
  return (state: Pick<PlanWindowState, "mana" | "life">) =>
    Math.max(
      0,
      ...options.map((option) => {
        if (state.life <= option.life) return 0;
        const colored = COLORS.reduce((sum, color) => sum + option.colored[color], 0);
        const covered = COLORS.reduce(
          (sum, color) => sum + Math.min(state.mana[color], option.colored[color]),
          0,
        );
        const remaining = COLORS.reduce(
          (sum, color) => sum + Math.max(0, state.mana[color] - option.colored[color]),
          0,
        );
        return (
          (covered + Math.min(option.generic, remaining)) / Math.max(1, colored + option.generic)
        );
      }),
    );
}

/** Enumerate all remaining pools so a generic payment cannot silently consume a later required color. */
export function payWindowCosts(
  state: PlanWindowState,
  costs: readonly string[],
): PlanWindowState[] {
  if (
    !Number.isSafeInteger(state.life) ||
    state.life < 1 ||
    COLORS.some((color) => !Number.isSafeInteger(state.mana[color]) || state.mana[color] < 0)
  )
    throw new Error("Invalid window resources");
  const options = compileWindowPayments(costs);
  const results = new Map<string, PlanWindowState>();
  for (const option of options) {
    const pool = Object.fromEntries(
      COLORS.map((color) => [color, state.mana[color] - option.colored[color]]),
    ) as Pool;
    const life = state.life - option.life;
    if (
      life <= 0 ||
      COLORS.some((color) => pool[color] < 0) ||
      COLORS.reduce((sum, color) => sum + pool[color], 0) < option.generic
    )
      continue;
    let operations = 0;
    function allocate(index: number, remaining: number, current: Pool) {
      if (++operations > WINDOW_STATE_POLICY.maximumPaymentTransitions)
        throw new Error("Window payment transition budget exceeded");
      if (index === COLORS.length) {
        if (remaining !== 0) return;
        const key = JSON.stringify([current, life]);
        results.set(key, { ...structuredClone(state), mana: current, life });
        if (results.size > WINDOW_STATE_POLICY.maximumPaymentStates)
          throw new Error("Window payment state budget exceeded");
        return;
      }
      const color = COLORS[index];
      const later = COLORS.slice(index + 1).reduce((sum, next) => sum + current[next], 0);
      for (
        let spent = Math.max(0, remaining - later);
        spent <= Math.min(current[color], remaining);
        spent++
      ) {
        allocate(index + 1, remaining - spent, { ...current, [color]: current[color] - spent });
      }
    }
    allocate(0, option.generic, pool);
  }
  return [...results.values()];
}

function activationManaStrings(costs: readonly unknown[]) {
  const expressions: string[] = [];
  for (const value of costs) {
    if (!value || typeof value !== "object") throw new UnsupportedWindow("Invalid activation cost");
    const cost = value as Record<string, unknown>;
    if (cost.kind === "tap-source") continue;
    if (cost.kind !== "mana" && cost.kind !== "hybrid-mana")
      throw new UnsupportedWindow("Additional activation resource needs state");
    const pips = cost.pips as Record<string, unknown> | undefined;
    if (
      !Number.isSafeInteger(cost.generic) ||
      (cost.generic as number) < 0 ||
      !pips ||
      COLORS.some((color) => !Number.isSafeInteger(pips[color]) || (pips[color] as number) < 0)
    ) {
      throw new UnsupportedWindow("Unquantified activation payment");
    }
    const hybrids = cost.hybridSymbols ?? [];
    if (!Array.isArray(hybrids) || hybrids.some((symbol) => typeof symbol !== "string"))
      throw new UnsupportedWindow("Invalid hybrid payment");
    expressions.push(
      "{" +
        cost.generic +
        "}" +
        COLORS.map((color) => ("{" + color + "}").repeat(pips[color] as number)).join("") +
        hybrids.join(""),
    );
  }
  return expressions;
}

type Ref = { oracleId: string; definitionId: string; alternativeDefinitionId?: string };
type Scenario =
  | { kind: "counter"; threat: Fact }
  | {
      kind: "redirect";
      threatTargetSelector: SelectorAst;
      threatTargetZone: "battlefield" | "stack";
      controllerRestriction: "any" | "restricted";
    }
  | { kind: "recover"; targetOracleId: string; recastToBattlefield?: boolean }
  | {
      kind: "protect";
      targetOracleId: string;
      threatRemoval: "destroy" | "exile";
      threatIsTargeted: boolean;
    };

function validatePhysicalState(basic: Basic, state: PlanWindowState) {
  const facts = new Map(basic.cardFacts.map((card) => [card.oracleId, card]));
  const used = new Map<string, number>();
  for (const zone of [
    state.hand,
    state.battlefield,
    state.graveyard,
    state.command,
    state.exile ?? {},
  ]) {
    for (const [oracleId, count] of Object.entries(zone)) {
      if (!facts.has(oracleId) || !Number.isSafeInteger(count) || count < 0)
        throw new Error("Invalid physical window identity");
      used.set(oracleId, (used.get(oracleId) ?? 0) + count);
    }
  }
  for (const [oracleId, count] of used) {
    if (count > facts.get(oracleId)!.quantity) throw new Error("Window duplicates a physical card");
  }
  for (const [oracleId, count] of Object.entries(state.tapped)) {
    if (!Number.isSafeInteger(count) || count < 0 || count > (state.battlefield[oracleId] ?? 0))
      throw new Error("Invalid tapped source count");
  }
  for (const [oracleId, count] of Object.entries(state.readyToTap ?? {})) {
    if (
      !facts.has(oracleId) ||
      !Number.isSafeInteger(count) ||
      count < 0 ||
      count > (state.battlefield[oracleId] ?? 0) - (state.tapped[oracleId] ?? 0)
    )
      throw new Error("Invalid readiness source count");
  }
  for (const [oracleId, effects] of Object.entries(state.protections ?? {})) {
    if (
      !(state.battlefield[oracleId] > 0) ||
      !Array.isArray(effects) ||
      effects.some(
        (effect) =>
          !["hexproof", "indestructible"].includes(effect.kind) ||
          typeof effect.duration !== "string" ||
          !effect.duration.trim(),
      )
    )
      throw new Error("Invalid protection state");
  }
}
function move(
  state: PlanWindowState,
  source: "hand" | "battlefield" | "graveyard",
  destination: "hand" | "battlefield" | "graveyard",
  oracleId: string,
) {
  if (!(state[source][oracleId] > 0)) throw new Error("Window source zone underflow");
  state[source][oracleId]--;
  state[destination][oracleId] = (state[destination][oracleId] ?? 0) + 1;
}

/** Explicit alternatives only. The casting card has already been reserved from
 * the hand, so another physical copy can pay a cost while that card cannot. */
function distinctHandSelector(selector: SelectorAst): SelectorAst {
  return {
    anyOf: selector.anyOf.map((branch) => ({
      allOf: branch.allOf.filter(
        (predicate) =>
          !(predicate.kind === "source-relation" && predicate.value === "other-than-source"),
      ),
    })),
  };
}
function alternativePayments(basic: Basic, state: PlanWindowState, ref: Ref, faceIndex: number) {
  const card = basic.intrinsicCapabilities.cards.find((card) => card.oracleId === ref.oracleId)!;
  const binding = card.abilities.find(
    (binding) => binding.definitionId === ref.alternativeDefinitionId,
  );
  if (
    !binding ||
    binding.definitionId !==
      "intrinsic:" +
        hash({
          semanticKey: card.semanticKey,
          profileHash: card.profileHash,
          key: binding.key,
          pointer: binding.pointer,
        })
  )
    throw new Error("Unbound alternative payment binding");
  const alternative = card.profile.abilities[Number(binding.pointer.split("/")[2])];
  if (
    !alternative ||
    alternative.abilityKey !== binding.key ||
    alternative.origin.faceIndex !== faceIndex ||
    alternative.kind !== "static" ||
    !("conditions" in alternative)
  )
    throw new Error("Invalid alternative payment binding");
  const instruction = alternative.instructions.filter(
    (instruction) => String(instruction.operation) === "alternative-cost",
  );
  if (instruction.length !== 1 || alternative.conditions.length !== 1)
    throw new UnsupportedWindow("Alternative payment structure is outside support");
  const fact = basic.cardFacts.find((fact) => fact.oracleId === ref.oracleId)!;
  const face = fact.faces.find((face) => face.faceIndex === faceIndex)!;
  const evidenceIds = alternative.origin.lineIndexes.map((index) => {
    const line = face.abilityLines.find((line) => line.lineIndex === index);
    if (!line) throw new Error("Missing alternative payment evidence");
    return line.evidence.evidenceId;
  });
  const statement = instruction[0].statement.replace(/\s+/g, " ").trim();
  const condition = alternative.conditions[0];
  if (
    /^You may cast this spell without paying its mana cost\.$/i.test(statement) &&
    /^You control a commander(?: permanent on the battlefield)?\.$/i.test(condition.statement)
  ) {
    const commanderQuery = alternative.queries.find(
      (query) =>
        condition.queryKeys.includes(query.queryKey) &&
        query.kind === "objects" &&
        query.location.kind === "zone" &&
        query.location.zone === "battlefield" &&
        query.perspective === "you" &&
        query.relation === "controlled-by" &&
        query.qualifier === "commander",
    );
    if (!commanderQuery)
      throw new UnsupportedWindow("Commander condition lacks a bound battlefield query");
    const present = basic.cardFacts.some(
      (fact) => fact.zone === "command" && (state.battlefield[fact.oracleId] ?? 0) > 0,
    );
    return { states: present ? [structuredClone(state)] : [], evidenceIds };
  }
  const payment =
    /^You may pay (\d+) life and exile (?:a|another|one) (?:white|blue|black|red|green|colorless) card from your hand rather than pay .+ mana cost\.$/i.exec(
      statement,
    );
  if (!payment || condition.kind !== "cost")
    throw new UnsupportedWindow("Alternative payment conditions need additional state support");
  const life = Number(payment[1]);
  if (
    !Number.isSafeInteger(life) ||
    !alternative.quantities.some(
      (quantity) =>
        condition.quantityKeys.includes(quantity.quantityKey) &&
        quantity.kind === "constant" &&
        quantity.value === life,
    )
  )
    throw new UnsupportedWindow("Alternative life payment is unquantified");
  const queries = alternative.queries.filter(
    (query) =>
      instruction[0].queryKeys.includes(query.queryKey) &&
      condition.queryKeys.includes(query.queryKey) &&
      query.kind === "objects" &&
      query.location.kind === "zone" &&
      query.location.zone === "hand" &&
      query.perspective === "you",
  );
  if (queries.length !== 1 || queries[0].kind !== "objects")
    throw new UnsupportedWindow("Alternative hand payment lacks one exact selector");
  const selector = queries[0].objects as SelectorAst;
  if (
    selector.anyOf.some((branch) =>
      branch.allOf.some(
        (predicate) => predicate.kind === "source-relation" && predicate.value === "source",
      ),
    )
  ) {
    throw new UnsupportedWindow("Casting source cannot supply its own hand payment");
  }
  const distinctPhysicalCard = distinctHandSelector(selector);
  const states: PlanWindowState[] = [];
  if (state.life <= life) return { states, evidenceIds };
  for (const [oracleId, count] of Object.entries(state.hand)) {
    if (count - (oracleId === ref.oracleId ? 1 : 0) <= 0) continue;
    const candidate = basic.cardFacts.find((card) => card.oracleId === oracleId)!;
    const legal = matchesSelectorOnCard(distinctPhysicalCard, candidate, {
      sourceOracleId: ref.oracleId,
      zone: "hand",
    });
    if (legal === null)
      throw new UnsupportedWindow("Alternative hand selector needs additional card state");
    if (!legal) continue;
    const next = structuredClone(state);
    next.hand[oracleId]--;
    next.exile ??= {};
    next.exile[oracleId] = (next.exile[oracleId] ?? 0) + 1;
    next.life -= life;
    states.push(next);
    if (states.length > WINDOW_STATE_POLICY.maximumPaymentStates)
      throw new Error("Alternative payment state budget exceeded");
  }
  return { states, evidenceIds };
}

export const BOUND_SUPPORT_OPERATION_V3_POLICY = Object.freeze({
  version: "BoundSupportOperationPolicy@3",
  statePolicy: WINDOW_STATE_POLICY,
  optionalResolution: "printed-you-may-return-with-bound-target-only",
});
export function executeBoundSupportUse(
  basic: Basic,
  state: PlanWindowState,
  ref: Ref,
  scenario: Scenario,
) {
  return executeSupportOperation(basic, state, ref, scenario, false);
}
export function executeBoundSupportUseV3(
  basic: Basic,
  state: PlanWindowState,
  ref: Ref,
  scenario: Scenario,
) {
  return {
    ...executeSupportOperation(basic, state, ref, scenario, true),
    policyVersion: BOUND_SUPPORT_OPERATION_V3_POLICY.version,
  };
}
function executeSupportOperation(
  basic: Basic,
  state: PlanWindowState,
  ref: Ref,
  scenario: Scenario,
  optionalResolution: boolean,
) {
  validatePhysicalState(basic, state);
  const fact = basic.cardFacts.find((card) => card.oracleId === ref.oracleId);
  const card = basic.intrinsicCapabilities.cards.find((card) => card.oracleId === ref.oracleId);
  const binding = card?.abilities.find((ability) => ability.definitionId === ref.definitionId);
  if (
    !fact ||
    !card ||
    !binding ||
    hash(card.profile) !== card.profileHash ||
    card.profile.oracleId !== fact.oracleId ||
    binding.definitionId !==
      "intrinsic:" +
        hash({
          semanticKey: card.semanticKey,
          profileHash: card.profileHash,
          key: binding.key,
          pointer: binding.pointer,
        })
  )
    throw new Error("Unbound window ability");
  const index = Number(binding.pointer.split("/")[2]);
  const ability = card.profile.abilities[index];
  if (!ability || ability.abilityKey !== binding.key || !("instructions" in ability))
    throw new Error("Invalid window instruction binding");
  const face = fact.faces.find((face) => face.faceIndex === ability.origin.faceIndex)!;
  const evidenceIds = ability.origin.lineIndexes.map((lineIndex) => {
    const line = face.abilityLines.find((line) => line.lineIndex === lineIndex);
    if (!line) throw new Error("Missing window rule evidence");
    return line.evidence.evidenceId;
  });
  const transitions: Array<{
    state: PlanWindowState;
    evidenceIds: string[];
    definitionId: string;
  }> = [];
  const result = (reason: string | null, unsupported = false) => ({
    policyVersion: WINDOW_STATE_POLICY.version,
    transitions,
    reason,
    unsupported,
    assumptions: [
      "Only the selected local ability resolves; no additional continuous restrictions or opposing responses are applied.",
    ],
  });
  try {
    if (ref.alternativeDefinitionId && ability.kind !== "spell")
      return result("An alternative spell payment cannot supply a trigger or activation", true);
    if (!("queries" in ability))
      return result("This grammar needs query-bound window projection", true);
    if ("limit" in ability && ability.limit.kind !== "none-stated")
      return result("Usage limit needs turn state", true);
    if (
      "conditions" in ability &&
      ability.conditions.length &&
      !(
        optionalResolution &&
        scenario.kind === "recover" &&
        /\byou may return target\b/i.test(face.oracleText ?? "") &&
        ability.conditions.every(
          (condition) =>
            condition.kind === "resolution" &&
            /^Returning the target(?:ed)? (?:permanent )?card is optional \(you may\)\.$/.test(
              condition.statement,
            ) &&
            !condition.quantityKeys.length &&
            condition.queryKeys.length > 0 &&
            condition.queryKeys.every((key) =>
              ability.instructions.some(
                (instruction) =>
                  instruction.operation === "move-zone" &&
                  instruction.queryKeys.includes(key) &&
                  /^You may return target /i.test(instruction.statement),
              ),
            ),
        )
      )
    )
      return result("Ability conditions need explicit state evaluation", true);
    let enters = false,
      taps = false;
    const costs: string[] = [];
    let paymentStates = [state];
    if (ability.kind === "activated") {
      if (!(state.battlefield[ref.oracleId] > 0) || !("costs" in ability))
        return result("Source must be on the battlefield");
      if ("activationTiming" in ability && ability.activationTiming !== "priority")
        return result("Activation window requires separate timing", true);
      for (const cost of ability.costs) {
        if (cost.kind === "tap-source") {
          if ((state.battlefield[ref.oracleId] ?? 0) <= (state.tapped[ref.oracleId] ?? 0))
            return result("Source is tapped");
          if (
            face.cardTypes.includes("Creature") &&
            !((state.readyToTap?.[ref.oracleId] ?? 0) > 0) &&
            !fact.keywords.includes("Haste")
          )
            return result("Creature tap readiness needs state", true);
          taps = true;
        } else if (cost.kind === "mana" || String(cost.kind) === "hybrid-mana") {
          costs.push(...activationManaStrings([cost]));
        } else return result("Additional activation payment needs explicit resources", true);
      }
    } else {
      if (!(state.hand[ref.oracleId] > 0) || !face.manaCost)
        return result("Source must be cast from hand");
      enters = ability.kind === "triggered";
      if (enters) {
        if (
          !("events" in ability) ||
          !ability.events.some(
            (event) =>
              /\benters?\b/i.test(event.statement) &&
              ability.queries.some(
                (query) =>
                  event.queryKeys.includes(query.queryKey) &&
                  query.kind === "objects" &&
                  matchesSelectorOnCard(query.objects as SelectorAst, fact, {
                    sourceOracleId: ref.oracleId,
                    zone: "battlefield",
                  }) === true,
              ),
          )
        ) {
          return result("Trigger event is not supplied", true);
        }
      } else if (ability.kind !== "spell")
        return result("Source ability is not a supplied operation", true);
      if (ref.alternativeDefinitionId) {
        const alternatives = alternativePayments(basic, state, ref, face.faceIndex);
        paymentStates = alternatives.states;
        evidenceIds.push(...alternatives.evidenceIds);
        costs.push("{0}");
      } else costs.push(face.manaCost);
      if (
        scenario.kind !== "recover" &&
        !face.cardTypes.includes("Instant") &&
        !fact.keywords.includes("Flash")
      )
        return result("Source cannot respond in this window");
    }
    const queries = ability.queries;
    const operation = (instruction: (typeof ability.instructions)[number]): string =>
      instruction.operation;
    const handled =
      scenario.kind === "counter"
        ? ["counter"]
        : scenario.kind === "redirect"
          ? ["change-target"]
          : scenario.kind === "protect"
            ? ["grant-keyword"]
            : ["move-zone", "lose-life"];
    if (ability.instructions.some((instruction) => !handled.includes(operation(instruction))))
      return result("Composite ability needs additional effect transitions", true);
    const granted = new Map<
      string,
      Array<{ kind: "hexproof" | "indestructible"; duration: string }>
    >();
    let recoveryDestination: "hand" | "battlefield" | null = null;
    let target: Fact | undefined;
    if (scenario.kind === "counter") {
      if (scenario.threat.faces.length !== 1)
        return result("A stack threat needs one explicitly selected face", true);
      const instruction = ability.instructions.find(
        (instruction) => operation(instruction) === "counter",
      );
      if (!instruction || !("queryKeys" in instruction))
        return result("Ability does not counter the threat");
      if ("statement" in instruction && /\bunless\b|\bmay pay\b/i.test(instruction.statement))
        return result("Opponent payment needs a conditional scenario", true);
      const selectors = queries.filter(
        (query) =>
          instruction.queryKeys.includes(query.queryKey) &&
          query.kind === "objects" &&
          query.location.kind === "zone" &&
          query.location.zone === "stack",
      );
      const legal = selectors.some(
        (query) =>
          query.kind === "objects" &&
          query.perspective !== "you" &&
          matchesSelectorOnCard(query.objects as SelectorAst, scenario.threat, {
            sourceOracleId: ref.oracleId,
            zone: "stack",
          }) === true,
      );
      if (!legal) return result("Threat is outside the counter selector");
      // Only a complete unconditional self clause is supported here. Conditional
      // restrictions require their own state and cannot be inferred from a substring.
      if (
        scenario.threat.faces.some((face) =>
          (face.oracleText ?? "")
            .split(face.name)
            .join("This spell")
            .split(/\r?\n/)
            .some((line) => /^This spell can['’]t be countered\.$/i.test(line.trim())),
        )
      ) {
        return result("Threat has a printed unconditional counter restriction");
      }
      if (
        scenario.threat.faces.some((face) => /can['’]t be countered/i.test(face.oracleText ?? ""))
      ) {
        return result("Conditional counter restrictions need additional state", true);
      }
    } else if (scenario.kind === "redirect") {
      if (!ability.instructions.some((instruction) => operation(instruction) === "change-target"))
        return result("Ability cannot redirect");
      if (scenario.controllerRestriction !== "any")
        return result("Controller-specific redirection needs additional state", true);
      if (scenario.threatTargetZone !== "battlefield")
        return result("Battlefield source is outside the threat target zone");
      if (state.protections?.[ref.oracleId]?.some((protection) => protection.kind === "hexproof"))
        return result("Source has active hexproof against the opposing threat");
      if (
        matchesSelectorOnCard(scenario.threatTargetSelector, fact, {
          sourceOracleId: ref.oracleId,
          zone: "battlefield",
        }) !== true
      )
        return result("Source is not a legal redirected target");
    } else if (scenario.kind === "protect") {
      target = basic.cardFacts.find((card) => card.oracleId === scenario.targetOracleId);
      if (!target || !(state.battlefield[target.oracleId] > 0))
        return result("Protected permanent is absent from the battlefield");
      for (const instruction of ability.instructions) {
        if (
          !("keyword" in instruction) ||
          !["hexproof", "indestructible"].includes(instruction.keyword) ||
          !("queryKeys" in instruction)
        )
          return result("Protection mechanism needs additional state", true);
        const keyword = instruction.keyword as "hexproof" | "indestructible";
        for (const query of ability.queries) {
          if (
            !instruction.queryKeys.includes(query.queryKey) ||
            query.kind !== "objects" ||
            query.location.kind !== "zone" ||
            query.location.zone !== "battlefield" ||
            !["you", "any"].includes(query.perspective)
          )
            continue;
          const candidates =
            query.selection === "all" ? Object.keys(state.battlefield) : [target.oracleId];
          for (const oracleId of candidates) {
            const permanent = basic.cardFacts.find((card) => card.oracleId === oracleId)!;
            if (
              !(state.battlefield[oracleId] > 0) ||
              matchesSelectorOnCard(query.objects as SelectorAst, permanent, {
                sourceOracleId: ref.oracleId,
                zone: "battlefield",
              }) !== true
            )
              continue;
            const effects = granted.get(oracleId) ?? [];
            effects.push({ kind: keyword, duration: instruction.duration });
            granted.set(oracleId, effects);
          }
        }
      }
      const effects = granted.get(target.oracleId) ?? [];
      if (
        !effects.some(
          (effect) =>
            (scenario.threatIsTargeted && effect.kind === "hexproof") ||
            (scenario.threatRemoval === "destroy" && effect.kind === "indestructible"),
        )
      ) {
        return result("Protection does not cover this target and removal method");
      }
    } else {
      target = basic.cardFacts.find((card) => card.oracleId === scenario.targetOracleId);
      if (!target || !(state.graveyard[scenario.targetOracleId] > 0))
        return result("Recovery target is absent from the graveyard");
      const instruction = ability.instructions.find(
        (instruction) =>
          operation(instruction) === "move-zone" &&
          "statement" in instruction &&
          (/\b(?:to|into) your hand\b|\bonto the battlefield\b/i.test(instruction.statement) ||
            (optionalResolution && /\bto the battlefield\b/i.test(instruction.statement))),
      );
      if (!instruction || !("queryKeys" in instruction) || !("statement" in instruction))
        return result("Recovery destination is outside support", true);
      const selectors = queries.filter(
        (query) =>
          instruction.queryKeys.includes(query.queryKey) &&
          query.kind === "objects" &&
          query.location.kind === "zone" &&
          query.location.zone === "graveyard",
      );
      if (
        !selectors.some(
          (query) =>
            query.kind === "objects" &&
            !["opponent", "each-opponent"].includes(query.perspective) &&
            matchesSelectorOnCard(query.objects as SelectorAst, target!, {
              sourceOracleId: ref.oracleId,
              zone: "graveyard",
            }) === true,
        )
      )
        return result("Recovery target fails the selector");
      recoveryDestination =
        /\bonto the battlefield\b/i.test(instruction.statement) ||
        (optionalResolution && /\bto the battlefield\b/i.test(instruction.statement))
          ? "battlefield"
          : "hand";
      if (scenario.recastToBattlefield && recoveryDestination === "hand") {
        if (
          target.faces.length !== 1 ||
          !target.faces[0].manaCost ||
          !target.faces[0].cardTypes.some((type) =>
            ["Artifact", "Creature", "Enchantment", "Planeswalker", "Battle"].includes(type),
          )
        ) {
          return result("Target recast mode is outside support", true);
        }
        costs.push(target.faces[0].manaCost);
      }
    }
    let lifeLost = 0;
    if (scenario.kind === "recover" && target) {
      for (const instruction of ability.instructions) {
        if (operation(instruction) !== "lose-life") continue;
        if (!("quantityKeys" in instruction) || !("quantities" in ability))
          return result("Life loss is unquantified", true);
        const quantities = ability.quantities.filter((q) =>
          instruction.quantityKeys.includes(q.quantityKey),
        );
        if (quantities.length !== 1) return result("Life loss is unquantified", true);
        const quantity = quantities[0];
        if (quantity.kind === "mana-value") {
          const query = ability.queries.find((query) => query.queryKey === quantity.queryKey);
          if (
            !query ||
            query.kind !== "objects" ||
            query.location.kind !== "zone" ||
            query.location.zone !== "graveyard"
          )
            return result("Life-loss dependency is outside this target state", true);
          lifeLost += target.manaValue;
        } else if (quantity.kind === "constant") lifeLost += quantity.value;
        else return result("Variable life loss needs state", true);
      }
    }
    for (const paymentState of paymentStates)
      for (const paid of payWindowCosts(paymentState, costs)) {
        if (ability.kind === "activated") {
          if (taps) {
            paid.tapped[ref.oracleId] = (paid.tapped[ref.oracleId] ?? 0) + 1;
            if ((paid.readyToTap?.[ref.oracleId] ?? 0) > 0) paid.readyToTap![ref.oracleId]--;
          }
        } else move(paid, "hand", enters ? "battlefield" : "graveyard", ref.oracleId);
        if (scenario.kind === "recover" && target && recoveryDestination) {
          move(paid, "graveyard", recoveryDestination, target.oracleId);
          if (scenario.recastToBattlefield && recoveryDestination === "hand")
            move(paid, "hand", "battlefield", target.oracleId);
          paid.life -= lifeLost;
        }
        if (scenario.kind === "protect") {
          paid.protections ??= {};
          for (const [oracleId, effects] of granted)
            paid.protections[oracleId] = [...(paid.protections[oracleId] ?? []), ...effects];
        }
        if (paid.life <= 0) continue;
        validatePhysicalState(basic, paid);
        transitions.push({ state: paid, evidenceIds, definitionId: ref.definitionId });
      }
    return result(
      transitions.length ? null : "The shared resource budget cannot pay this operation",
    );
  } catch (error) {
    if (error instanceof UnsupportedWindow) return result(error.message, true);
    throw error;
  }
}

const poolSchema = z.strictObject({
  W: z.number().int().nonnegative(),
  U: z.number().int().nonnegative(),
  B: z.number().int().nonnegative(),
  R: z.number().int().nonnegative(),
  G: z.number().int().nonnegative(),
  C: z.number().int().nonnegative(),
});
const countsSchema = z.record(z.string().min(1), z.number().int().nonnegative());
const zonesSchema = z.strictObject({
  hand: countsSchema,
  battlefield: countsSchema,
  graveyard: countsSchema,
  command: countsSchema,
  exile: countsSchema,
});
function declaredZones(state: PlanWindowState) {
  return {
    hand: { ...state.hand },
    battlefield: { ...state.battlefield },
    graveyard: { ...state.graveyard },
    command: { ...state.command },
    exile: { ...state.exile },
  };
}
export const conditionalSupportWindowsSchema = z
  .strictObject({
    schemaVersion: z.literal("ConditionalSupportWindows@1"),
    policyVersion: z.enum(["PlanWindowStatePolicy@1", WINDOW_STATE_POLICY.version]),
    scope: z.literal("single-ability-under-declared-resources"),
    assumptions: z.array(z.string().min(1)),
    frames: z
      .array(
        z.strictObject({
          sourceOracleId: z.string().min(1),
          definitionId: z.string().min(1),
          targetOracleId: z.string().nullable(),
          paymentDefinitionId: z.string().min(1).optional(),
          paymentAbilityPointer: z.string().min(1).optional(),
          scenarioLabel: z
            .enum(["alternative-missing-support", "alternative-support-supplied"])
            .optional(),
          declaredZones: zonesSchema.optional(),
          kind: z.enum(["counter", "redirect", "recover", "protect"]),
          supported: z.boolean(),
          unsupported: z.boolean(),
          reason: z.string().nullable(),
          evidenceIds: z.array(z.string().min(1)).min(1),
          declaredMana: poolSchema,
          declaredLife: z.number().int().positive(),
          outcomes: z.array(
            z.strictObject({
              mana: poolSchema,
              life: z.number().int().positive(),
              zones: zonesSchema.optional(),
            }),
          ),
        }),
      )
      .max(WINDOW_STATE_POLICY.maximumFrames),
  })
  .superRefine((report, context) => {
    report.frames.forEach((frame, index) => {
      const alternative = Boolean(
        frame.paymentDefinitionId || frame.paymentAbilityPointer || frame.scenarioLabel,
      );
      if (
        alternative &&
        (report.policyVersion !== "PlanWindowStatePolicy@2" ||
          !frame.paymentDefinitionId ||
          !frame.paymentAbilityPointer ||
          !frame.scenarioLabel ||
          !frame.declaredZones)
      ) {
        context.addIssue({
          code: "custom",
          path: ["frames", index],
          message: "Alternative payment probe lacks complete versioned binding and state",
        });
      }
      if (
        report.policyVersion === "PlanWindowStatePolicy@2" &&
        !frame.unsupported &&
        (!frame.declaredZones || frame.outcomes.some((outcome) => !outcome.zones))
      ) {
        context.addIssue({
          code: "custom",
          path: ["frames", index],
          message: "Evaluated window lacks its declared or resulting zones",
        });
      }
    });
  });

/** These are explicit conditional probes, not a distribution of observed game states. */
export function projectConditionalSupportWindows(basic: Basic, targetOracleIds: readonly string[]) {
  type Frame = z.infer<typeof conditionalSupportWindowsSchema>["frames"][number];
  const frames: Frame[] = [];
  const targets = basic.cardFacts.filter((fact) => targetOracleIds.includes(fact.oracleId));
  for (const card of basic.intrinsicCapabilities.cards) {
    const source = basic.cardFacts.find((fact) => fact.oracleId === card.oracleId)!;
    for (const [index, ability] of card.profile.abilities.entries()) {
      if (!("instructions" in ability)) continue;
      const operations = ability.instructions.map((instruction) =>
        "operation" in instruction ? String(instruction.operation) : instruction.kind,
      );
      const kinds: Array<"counter" | "redirect" | "recover" | "protect"> = [];
      if (operations.includes("counter")) kinds.push("counter");
      if (operations.includes("change-target")) kinds.push("redirect");
      if (
        ability.instructions.some(
          (instruction) =>
            "operation" in instruction &&
            instruction.operation === "grant-keyword" &&
            "keyword" in instruction &&
            ["hexproof", "indestructible"].includes(instruction.keyword),
        )
      )
        kinds.push("protect");
      if (
        operations.includes("move-zone") &&
        "queries" in ability &&
        ability.queries.some(
          (query) =>
            query.kind === "objects" &&
            query.location.kind === "zone" &&
            query.location.zone === "graveyard",
        )
      )
        kinds.push("recover");
      if (!kinds.length) continue;
      const binding = card.abilities.find((ability) => ability.pointer === "/abilities/" + index);
      const face = source.faces.find((face) => face.faceIndex === ability.origin.faceIndex);
      if (!binding || !face) throw new Error("Unbound conditional support window");
      const evidenceIds = ability.origin.lineIndexes.map((lineIndex) => {
        const line = face.abilityLines.find((line) => line.lineIndex === lineIndex);
        if (!line) throw new Error("Missing conditional window evidence");
        return line.evidence.evidenceId;
      });
      for (const kind of kinds) {
        for (const target of kind === "counter" ? [null] : targets) {
          if (target?.oracleId === source.oracleId) continue;
          if (frames.length >= WINDOW_STATE_POLICY.maximumFrames)
            throw new Error("Conditional support window budget exceeded");
          const state: PlanWindowState = {
            hand: {},
            battlefield: {},
            graveyard: {},
            command: {},
            tapped: {},
            readyToTap: {},
            mana: zeroPool(),
            life: 40,
          };
          const frame: Frame = {
            sourceOracleId: source.oracleId,
            definitionId: binding.definitionId,
            targetOracleId: target?.oracleId ?? null,
            kind,
            supported: false,
            unsupported: false,
            reason: null,
            evidenceIds,
            declaredMana: zeroPool(),
            declaredLife: 40,
            outcomes: [],
          };
          try {
            const sourceCosts =
              ability.kind === "activated" && "costs" in ability
                ? activationManaStrings(ability.costs)
                : face.manaCost
                  ? [face.manaCost]
                  : [];
            if (ability.kind !== "activated" && !face.manaCost)
              throw new UnsupportedWindow("No supported casting cost");
            const funding = compileWindowPayments(sourceCosts)[0];
            state.mana = { ...funding.colored, C: funding.colored.C + funding.generic };
            if (ability.kind === "activated") {
              state.battlefield[source.oracleId] = 1;
              state.readyToTap![source.oracleId] = 1;
            } else state.hand[source.oracleId] = 1;
            let scenario: Scenario;
            if (kind === "counter") {
              const threat: Fact = {
                ...source,
                oracleId: "declared-opposing-instant",
                name: "Declared opposing instant",
                manaValue: 2,
                faces: [
                  {
                    ...face,
                    name: "Declared opposing instant",
                    cardTypes: ["Instant"],
                    colors: ["U"],
                    supertypes: [],
                    subtypes: [],
                    manaCost: "{U}{U}",
                    typeLine: "Instant",
                    oracleText: "",
                    abilityLines: [],
                  },
                ],
              };
              scenario = { kind: "counter", threat };
            } else if (kind === "protect" && target) {
              state.battlefield[target.oracleId] = 1;
              scenario = {
                kind: "protect",
                targetOracleId: target.oracleId,
                threatRemoval: "destroy",
                threatIsTargeted: true,
              };
            } else if (kind === "redirect" && target) {
              state.battlefield[target.oracleId] = 1;
              const type = target.faces[0].cardTypes.find((type) =>
                ["Creature", "Artifact", "Enchantment", "Planeswalker", "Battle", "Land"].includes(
                  type,
                ),
              );
              if (!type)
                throw new UnsupportedWindow("Target is not a battlefield permanent in this probe");
              scenario = {
                kind: "redirect",
                controllerRestriction: "any",
                threatTargetZone: "battlefield",
                threatTargetSelector: {
                  anyOf: [{ allOf: [{ kind: "card-type", operator: "is", value: type }] }],
                },
              };
            } else if (target) {
              state.graveyard[target.oracleId] = 1;
              scenario = { kind: "recover", targetOracleId: target.oracleId };
            } else throw new UnsupportedWindow("Conditional target is absent");
            frame.declaredMana = { ...state.mana };
            frame.declaredZones = declaredZones(state);
            const result = executeBoundSupportUse(
              basic,
              state,
              { oracleId: source.oracleId, definitionId: binding.definitionId },
              scenario,
            );
            frame.supported = result.transitions.length > 0 && !result.unsupported;
            frame.unsupported = result.unsupported;
            frame.reason = result.reason;
            frame.outcomes = result.transitions.map((transition) => ({
              mana: transition.state.mana,
              life: transition.state.life,
              zones: declaredZones(transition.state),
            }));
          } catch (error) {
            if (!(error instanceof UnsupportedWindow)) throw error;
            frame.unsupported = true;
            frame.reason = error.message;
          }
          frames.push(frame);
        }
      }
    }
  }
  // Alternatives are separate declared scenarios, never a fallback from a failed
  // printed payment or a statement about how often the required state occurs.
  for (const card of basic.intrinsicCapabilities.cards) {
    const source = basic.cardFacts.find((fact) => fact.oracleId === card.oracleId)!;
    for (const [ai, alternative] of card.profile.abilities.entries()) {
      if (
        alternative.kind !== "static" ||
        !("conditions" in alternative) ||
        !alternative.instructions.some(
          (instruction) => String(instruction.operation) === "alternative-cost",
        )
      )
        continue;
      const paymentBinding = card.abilities.find(
        (binding) => binding.pointer === "/abilities/" + ai,
      );
      if (!paymentBinding) throw new Error("Unbound alternative support probe");
      const face = source.faces.find((face) => face.faceIndex === alternative.origin.faceIndex)!;
      const alternativeEvidence = alternative.origin.lineIndexes.map((index) => {
        const line = face.abilityLines.find((line) => line.lineIndex === index);
        if (!line) throw new Error("Missing alternative support probe evidence");
        return line.evidence.evidenceId;
      });
      for (const [si, spell] of card.profile.abilities.entries()) {
        if (
          spell.kind !== "spell" ||
          !("conditions" in spell) ||
          spell.origin.faceIndex !== face.faceIndex ||
          !spell.instructions.some((instruction) => String(instruction.operation) === "counter")
        )
          continue;
        const binding = card.abilities.find((binding) => binding.pointer === "/abilities/" + si);
        if (!binding) throw new Error("Unbound counter support probe");
        const commanders = basic.cardFacts
          .filter((fact) => fact.zone === "command" && fact.oracleId !== source.oracleId)
          .sort((a, b) => a.oracleId.localeCompare(b.oracleId));
        const missing: PlanWindowState = {
          hand: { [source.oracleId]: 1 },
          battlefield: {},
          graveyard: {},
          command: Object.fromEntries(commanders.map((fact) => [fact.oracleId, fact.quantity])),
          tapped: {},
          mana: zeroPool(),
          life: 40,
        };
        const supplied = structuredClone(missing);
        if (
          alternative.queries.some(
            (query) =>
              query.kind === "objects" &&
              query.qualifier === "commander" &&
              query.location.kind === "zone" &&
              query.location.zone === "battlefield",
          ) &&
          commanders.length
        ) {
          const commander = commanders[0];
          supplied.command[commander.oracleId]--;
          supplied.battlefield[commander.oracleId] = 1;
        }
        const handQuery = alternative.queries.find(
          (query) =>
            query.kind === "objects" &&
            query.location.kind === "zone" &&
            query.location.zone === "hand",
        );
        if (handQuery?.kind === "objects") {
          const candidate = basic.cardFacts
            .filter(
              (fact) =>
                fact.zone === "main" && (fact.oracleId !== source.oracleId || fact.quantity > 1),
            )
            .sort((a, b) => a.oracleId.localeCompare(b.oracleId))
            .find(
              (fact) =>
                matchesSelectorOnCard(
                  distinctHandSelector(handQuery.objects as SelectorAst),
                  fact,
                  { sourceOracleId: source.oracleId, zone: "hand" },
                ) === true,
            );
          if (candidate)
            supplied.hand[candidate.oracleId] = (supplied.hand[candidate.oracleId] ?? 0) + 1;
        }
        const cases = [
          { state: missing, label: "alternative-missing-support" as const },
          ...(JSON.stringify(declaredZones(missing)) !== JSON.stringify(declaredZones(supplied))
            ? [{ state: supplied, label: "alternative-support-supplied" as const }]
            : []),
        ];
        const threat: Fact = {
          ...source,
          oracleId: "declared-opposing-instant",
          name: "Declared opposing instant",
          manaValue: 2,
          faces: [
            {
              ...face,
              name: "Declared opposing instant",
              cardTypes: ["Instant"],
              colors: ["U"],
              supertypes: [],
              subtypes: [],
              manaCost: "{U}{U}",
              typeLine: "Instant",
              oracleText: "",
              abilityLines: [],
            },
          ],
        };
        for (const scenario of cases) {
          if (frames.length >= WINDOW_STATE_POLICY.maximumFrames)
            throw new Error("Conditional support window budget exceeded");
          const result = executeBoundSupportUse(
            basic,
            scenario.state,
            {
              oracleId: source.oracleId,
              definitionId: binding.definitionId,
              alternativeDefinitionId: paymentBinding.definitionId,
            },
            { kind: "counter", threat },
          );
          frames.push({
            sourceOracleId: source.oracleId,
            definitionId: binding.definitionId,
            targetOracleId: null,
            paymentDefinitionId: paymentBinding.definitionId,
            paymentAbilityPointer: paymentBinding.pointer,
            scenarioLabel: scenario.label,
            kind: "counter",
            supported: result.transitions.length > 0 && !result.unsupported,
            unsupported: result.unsupported,
            reason: result.reason,
            evidenceIds: [
              ...new Set([
                ...alternativeEvidence,
                ...spell.origin.lineIndexes.map((index) => {
                  const line = face.abilityLines.find((line) => line.lineIndex === index);
                  if (!line) throw new Error("Missing counter support probe evidence");
                  return line.evidence.evidenceId;
                }),
              ]),
            ],
            declaredMana: { ...scenario.state.mana },
            declaredLife: scenario.state.life,
            declaredZones: declaredZones(scenario.state),
            outcomes: result.transitions.map((transition) => ({
              mana: transition.state.mana,
              life: transition.state.life,
              zones: declaredZones(transition.state),
            })),
          });
        }
      }
    }
  }
  return conditionalSupportWindowsSchema.parse({
    schemaVersion: "ConditionalSupportWindows@1",
    policyVersion: WINDOW_STATE_POLICY.version,
    scope: "single-ability-under-declared-resources",
    assumptions: [
      "Source access, printed characteristics, turn readiness and a matching opposing threat are declared per frame.",
      "The resource pool funds the selected source operation, and life starts at 40; these are conditional probes.",
      "These probes supply no unconditional survival or recovery probability and execute no additional continuous effects or trigger chains.",
    ],
    frames,
  });
}

export const PERMISSION_CASTING_PAYMENT_POLICY = Object.freeze({
  version: "PermissionCastingPaymentPolicy@1",
  withoutManaCost: "waive-printed-mana-cost-only",
  anyColor: "colored-requirements-only-preserve-colorless",
  activation: "not-modified",
  unknownCosts: "reject",
  additionalManaCosts: "still-paid",
});
export const permissionCastingPaymentFlagsSchema = z.strictObject({
  withoutManaCost: z.boolean(),
  spendAsAnyColor: z.boolean(),
});
/** Pays a known casting-cost expression. Caller must first bind the permission,
 * spell and every additional obligation; absent/unsupported costs are not zero. */
export function payPermissionCastingCost(
  state: PlanWindowState,
  printedManaCost: string,
  additionalManaCosts: readonly string[],
  rawFlags: unknown,
) {
  const flags = permissionCastingPaymentFlagsSchema.parse(rawFlags);
  const costs = z
    .array(z.string().min(1))
    .min(1)
    .parse([printedManaCost, ...additionalManaCosts]);
  const valid = validateWindowCostExpressions(costs);
  if (!valid.supported)
    throw new Error("Permission casting payment has an unsupported cost: " + valid.reason);
  const selected = [flags.withoutManaCost ? "{0}" : printedManaCost, ...additionalManaCosts];
  const effective = flags.spendAsAnyColor
    ? selected.map((cost) =>
        cost.replace(
          /\{([^}]+)\}/g,
          (_symbol, body: string) =>
            "{" +
            [...new Set(body.split("/").map((term) => (/^[WUBRG]$/.test(term) ? "1" : term)))].join(
              "/",
            ) +
            "}",
        ),
      )
    : selected;
  return {
    schemaVersion: "PermissionCastingPayment@1" as const,
    visibility: "internal" as const,
    policyVersion: PERMISSION_CASTING_PAYMENT_POLICY.version,
    policyHash: hash(PERMISSION_CASTING_PAYMENT_POLICY),
    flags,
    printedManaCost,
    additionalManaCosts: [...additionalManaCosts],
    effectiveCostExpressions: effective,
    states: payWindowCosts(state, effective),
  };
}
