import { z } from "zod";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { solveFiniteDecision } from "./finite-decision";

const id = z.string().regex(/^[a-z][a-z0-9-]*$/).max(80), count = z.number().int().min(0).max(100);
const slotSchema = z.object({ cardIds: z.array(id).min(1).max(20), zone: z.enum(["hand", "command"]) }).strict();
const eventSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("draw"), count: z.number().int().min(1).max(7) }).strict(),
  z.object({ kind: z.literal("select"), look: z.number().int().min(1).max(7), keep: z.number().int().min(0).max(7) }).strict(),
  z.object({ kind: z.literal("tutor"), sourceCardIds: z.array(id).min(1).max(20), targetCardIds: z.array(id).min(1).max(20), costCredits: z.number().int().min(0).max(256) }).strict(),
  z.object({ kind: z.literal("convert"), cardIds: z.array(id).min(1).max(20) }).strict(),
]);
const schema = z.object({
  schemaVersion: z.literal("FiniteAccessPolicy@1"), origin: z.literal("derived-mutation"), semantics: z.literal("observed-access-credit-model"),
  cards: z.array(z.object({ id, library: count, hand: count, command: count, liquidationCredits: z.number().int().min(0).max(16) }).strict()).min(1).max(20),
  openingHandSize: z.number().int().min(0).max(7), initialCredits: z.number().int().min(0).max(256), events: z.array(eventSchema).max(16),
  routes: z.array(z.object({ id, slots: z.array(slotSchema).min(1).max(8), requiredCredits: z.number().int().min(0).max(256) }).strict()).min(1).max(8),
  unsupportedMechanisms: z.array(z.string().min(1)).max(100),
  budget: z.object({ maximumStates: z.number().int().min(1).max(10000), maximumEdges: z.number().int().min(1).max(50000), maximumCompilerOperations: z.number().int().min(1).max(1000000), maximumArithmeticOperations: z.number().int().min(1).max(1000000), maximumIntegerBits: z.number().int().min(1).max(32768) }).strict(),
}).strict();
type Input = z.infer<typeof schema>;
type State = { library: number[]; hand: number[]; command: number[]; spent: number[]; revealed: number[]; credits: number };
type GraphNode = { id: string; kind: "terminal"; achievedRouteIds: string[] }
  | { id: string; kind: "chance"; outcomes: Array<{ target: string; weight: number }> }
  | { id: string; kind: "decision"; actions: Array<{ actionId: string; target: string }> };
type Family = Omit<Input["routes"][number], "id"> & { familyId: string; aliases: string[] };
export class FiniteAccessError extends Error {
  constructor(readonly code: string, message: string) { super(`${code}: ${message}`); this.name = "FiniteAccessError"; }
}
function fail(code: string, message: string): never { throw new FiniteAccessError(code, message); }
function unique(values: string[], label: string) { if (new Set(values).size !== values.length) fail("ACCESS_INPUT_INVALID", `Duplicate ${label}.`); }
function parse(raw: unknown) {
  const parsed = schema.safeParse(raw); if (!parsed.success) fail("ACCESS_INPUT_INVALID", parsed.error.message);
  const input = parsed.data;
  if (input.unsupportedMechanisms.length) fail("ACCESS_UNSUPPORTED_MECHANISM", input.unsupportedMechanisms.join(", "));
  unique(input.cards.map((item) => item.id), "card identities"); unique(input.routes.map((item) => item.id), "route identities");
  const ids = new Set(input.cards.map((item) => item.id));
  const references = (values: string[]) => { unique(values, "card references"); if (values.some((id) => !ids.has(id))) fail("ACCESS_INPUT_INVALID", "Unknown card reference."); values.sort(); };
  const library = input.cards.reduce((sum, item) => sum + item.library, 0), total = input.cards.reduce((sum, item) => sum + item.library + item.hand + item.command, 0);
  if (total > 100 || input.openingHandSize > library || input.cards.some((item) => item.library + item.hand + item.command === 0) || input.cards.reduce((sum, item) => sum + item.command, 0) > 2) fail("ACCESS_INPUT_INVALID", "Invalid declared physical population or opening hand.");
  if (input.openingHandSize + input.events.reduce((sum, event) => sum + (event.kind === "draw" ? event.count : event.kind === "select" ? event.look : 0), 0) > 15) fail("ACCESS_INPUT_INVALID", "At most 15 random observations are supported.");
  for (const event of input.events) {
    if (event.kind === "select" && event.keep > event.look) fail("ACCESS_INPUT_INVALID", "Selection keep exceeds look scope.");
    if (event.kind === "tutor") { references(event.sourceCardIds); references(event.targetCardIds); }
    if (event.kind === "convert") references(event.cardIds);
  }
  for (const route of input.routes) { route.slots.forEach((slot) => references(slot.cardIds)); route.slots.sort((a, b) => hash(a).localeCompare(hash(b))); }
  input.cards.sort((a, b) => a.id.localeCompare(b.id)); input.routes.sort((a, b) => a.id.localeCompare(b.id));
  return input;
}

/** Explicit toy access/credit algebra. No Oracle rules, semantic-library contract,
 * real mana model, game simulation, workflow node or production acceptance. */
export function compileFiniteAccessPolicy(raw: unknown) {
  const input = parse(raw), families = new Map<string, Family>();
  for (const { id, ...body } of input.routes) {
    const familyId = hash(body), existing = families.get(familyId);
    if (existing) existing.aliases.push(id); else families.set(familyId, { ...body, familyId, aliases: [id] });
  }
  const routes = [...families.values()].sort((a, b) => a.familyId.localeCompare(b.familyId));
  const cards = input.cards, index = new Map(cards.map((card, i) => [card.id, i]));
  const initial: State = { library: cards.map((item) => item.library), hand: cards.map((item) => item.hand), command: cards.map((item) => item.command), spent: cards.map(() => 0), revealed: cards.map(() => 0), credits: input.initialCredits };
  const events = [{ kind: "draw" as const, count: input.openingHandSize }, ...input.events];
  const nodes = new Map<string, GraphNode>(), ids = new Map<string, string>();
  let operations = 0, edges = 0;
  const spend = () => { if (++operations > input.budget.maximumCompilerOperations) fail("ACCESS_COMPILER_BUDGET", "Compiler/assignment budget exceeded; no sampling or weaker estimate."); };
  const counts = (values: number[]) => Object.fromEntries(cards.map((item, i) => [item.id, values[i]]));
  const observations = new Map<string, { eventIndex: number; library: Record<string, number>; hand: Record<string, number>; command: Record<string, number>; revealed: Record<string, number>; spent: Record<string, number>; credits: number }>();
  const actionDetails = new Map<string, Record<string, unknown>>();
  function intern(phase: unknown, state: State, make: (id: string) => GraphNode): string {
    spend();
    const key = hash({ phase, state }), old = ids.get(key); if (old) return old;
    if (ids.size >= input.budget.maximumStates) fail("ACCESS_STATE_BUDGET", "Observed-state budget exceeded; no result.");
    for (let i = 0; i < cards.length; i++) if (state.library[i] + state.hand[i] + state.command[i] + state.spent[i] + state.revealed[i] !== cards[i].library + cards[i].hand + cards[i].command) fail("ACCESS_MASS_INVALID", "Physical-copy conservation failed.");
    const id = `state:${key}`; ids.set(key, id);
    const node = make(id); edges += node.kind === "terminal" ? 0 : node.kind === "chance" ? node.outcomes.length : node.actions.length;
    if (edges > input.budget.maximumEdges) fail("ACCESS_EDGE_BUDGET", "Observed-state edge budget exceeded; no result.");
    nodes.set(id, node); return id;
  }
  function decision(id: string, eventIndex: number, state: State, actions: Array<{ detail: Record<string, unknown>; target: string }>): GraphNode {
    observations.set(id, { eventIndex, library: counts(state.library), hand: counts(state.hand), command: counts(state.command), revealed: counts(state.revealed), spent: counts(state.spent), credits: state.credits });
    return { id, kind: "decision", actions: actions.map(({ detail, target }) => { const actionId = detail.kind === "skip" ? "0:skip" : `action:${hash(detail)}`; actionDetails.set(actionId, detail); return { actionId, target }; }).sort((a, b) => a.actionId.localeCompare(b.actionId)) };
  }
  function minimumReservedCredits(state: State, route: Family): number | null {
    const available = { hand: [...state.hand], command: [...state.command] }, memo = new Map<string, number | null>();
    function assign(slotIndex: number): number | null {
      spend(); if (slotIndex === route.slots.length) return 0;
      const key = JSON.stringify([slotIndex, available]); if (memo.has(key)) return memo.get(key)!;
      const slot = route.slots[slotIndex]; let minimum: number | null = null;
      for (const cardId of slot.cardIds) {
        const i = index.get(cardId)!; if (!available[slot.zone][i]) continue;
        available[slot.zone][i]--; const rest = assign(slotIndex + 1); available[slot.zone][i]++;
        if (rest !== null) { const value = rest + (slot.zone === "hand" ? cards[i].liquidationCredits : 0); if (minimum === null || value < minimum) minimum = value; }
      }
      memo.set(key, minimum); return minimum;
    }
    return assign(0);
  }
  function terminal(state: State): string {
    return intern({ kind: "terminal" }, state, (id) => {
      const resource = state.credits + state.hand.reduce((sum, count, i) => sum + count * cards[i].liquidationCredits, 0), achievedRouteIds: string[] = [];
      for (const route of routes) {
        const reserved = minimumReservedCredits(state, route);
        if (reserved !== null) achievedRouteIds.push(`components:${route.familyId}`);
        if (resource >= route.requiredCredits) achievedRouteIds.push(`resources:${route.familyId}`);
        if (reserved !== null && resource - reserved >= route.requiredCredits) achievedRouteIds.push(`ready:${route.familyId}`);
      }
      return { id, kind: "terminal", achievedRouteIds };
    });
  }
  function selection(eventIndex: number, state: State, keep: number): string {
    return intern({ kind: "select", eventIndex }, state, (id) => {
      const due = Math.min(keep, state.revealed.reduce((sum, value) => sum + value, 0)), actions: Array<{ detail: Record<string, unknown>; target: string }> = [];
      function allocate(i: number, left: number, chosen: number[]) {
        spend();
        if (i === cards.length) {
          if (left) return;
          const next = structuredClone(state);
          for (let j = 0; j < cards.length; j++) { next.hand[j] += chosen[j]; next.spent[j] += next.revealed[j] - chosen[j]; next.revealed[j] = 0; }
          actions.push({ detail: { kind: "keep", selected: counts(chosen) }, target: visit(eventIndex + 1, next) }); return;
        }
        const capacityAfter = state.revealed.slice(i + 1).reduce((sum, value) => sum + value, 0);
        for (let take = Math.max(0, left - capacityAfter); take <= Math.min(left, state.revealed[i]); take++) allocate(i + 1, left - take, [...chosen, take]);
      }
      allocate(0, due, []); return decision(id, eventIndex - 1, state, actions);
    });
  }
  function draw(eventIndex: number, state: State, remaining: number): string {
    const event = events[eventIndex];
    if (remaining === 0 || !state.library.some(Boolean)) return event.kind === "select" ? selection(eventIndex, state, event.keep) : visit(eventIndex + 1, state);
    return intern({ kind: "draw", eventIndex, remaining }, state, (id) => ({ id, kind: "chance", outcomes: state.library.flatMap((weight, i) => {
      if (!weight) return [];
      const next = structuredClone(state); next.library[i]--; next[event.kind === "select" ? "revealed" : "hand"][i]++;
      return [{ weight, target: draw(eventIndex, next, remaining - 1) }];
    }) }));
  }
  function visit(eventIndex: number, state: State): string {
    spend(); if (eventIndex === events.length) return terminal(state);
    const event = events[eventIndex];
    if (event.kind === "draw" || event.kind === "select") return draw(eventIndex, state, event.kind === "draw" ? event.count : event.look);
    return intern({ kind: "opportunity", eventIndex }, state, (id) => {
      const actions = [{ detail: { kind: "skip" } as Record<string, unknown>, target: visit(eventIndex + 1, state) }];
      if (event.kind === "convert") {
        for (const cardId of event.cardIds) {
          const i = index.get(cardId)!; if (!state.hand[i] || !cards[i].liquidationCredits) continue;
          const next = structuredClone(state); next.hand[i]--; next.spent[i]++; next.credits += cards[i].liquidationCredits;
          actions.push({ detail: { kind: "convert", cardId, credits: cards[i].liquidationCredits }, target: visit(eventIndex + 1, next) });
        }
      } else if (state.credits >= event.costCredits) {
        for (const source of event.sourceCardIds) for (const target of event.targetCardIds) {
          spend(); const from = index.get(source)!, to = index.get(target)!; if (!state.hand[from] || !state.library[to]) continue;
          const next = structuredClone(state); next.hand[from]--; next.spent[from]++; next.library[to]--; next.hand[to]++; next.credits -= event.costCredits;
          actions.push({ detail: { kind: "tutor", source, target, costCredits: event.costCredits }, target: visit(eventIndex + 1, next) });
        }
      }
      return decision(id, eventIndex - 1, state, actions);
    });
  }
  const root = visit(0, initial);
  const graph = { schemaVersion: "FiniteObservedDecision@1", origin: "derived-mutation", semantics: "observed-state-chance-dag", root,
    routeIds: routes.flatMap((route) => ["components", "resources", "ready"].map((event) => `${event}:${route.familyId}`)), objectiveRouteIds: routes.map((route) => `ready:${route.familyId}`),
    nodes: [...nodes.values()].sort((a, b) => a.id.localeCompare(b.id)),
    budget: { maximumStates: input.budget.maximumStates, maximumEdges: input.budget.maximumEdges, maximumArithmeticOperations: input.budget.maximumArithmeticOperations, maximumIntegerBits: input.budget.maximumIntegerBits } };
  return { input, routes, graph, observations, actionDetails, compilerOperations: operations };
}

export function analyzeFiniteAccessPolicy(raw: unknown) {
  const compiled = compileFiniteAccessPolicy(raw), result = solveFiniteDecision(compiled.graph), probabilities = new Map(result.routeProbabilities.map((item) => [item.routeId, item.probability]));
  return { schemaVersion: "FiniteAccessPolicyResult@1" as const, origin: "derived-mutation" as const, executionKind: "offline-feasibility" as const,
    inputHash: hash(compiled.input), graphHash: hash(compiled.graph), objectiveProbability: result.objectiveProbability,
    routes: compiled.routes.map((route) => ({ ...route, components: probabilities.get(`components:${route.familyId}`)!, resources: probabilities.get(`resources:${route.familyId}`)!, ready: probabilities.get(`ready:${route.familyId}`)! })),
    policy: result.policy.map((action) => ({ ...action, detail: compiled.actionDetails.get(action.actionId)!, observation: compiled.observations.get(action.nodeId)! })).sort((a, b) => a.observation.eventIndex - b.observation.eventIndex || a.nodeId.localeCompare(b.nodeId)),
    statistics: { ...result.statistics, compilerOperations: compiled.compilerOperations },
    ruleExecutionVerified: false as const, gameEndVerified: false as const, isWorkflowNodePass: false as const,
    limitations: ["Explicit derived-mutation access/credit algebra only; card IDs, source lists and credit values are assumptions, not Oracle interpretations or MTG mana.",
      "Draw and look are without replacement, up to the remaining library. Select keeps exactly min(keep, observed); all other observed cards become inaccessible, not bottom-ordered library cards.",
      "Tutor opportunities consume one hand source and already available credits, select one declared remaining target, and leave the unobserved library uniformly shuffled. Convert consumes one hand card once.",
      "Terminal components reserve distinct physical copies; resource credits can only use the account and unreserved hand copies. Command access alone does not imply battlefield presence or casting feasibility.",
      "Every marginal uses the same policy optimizing the declared union of ready routes. Ties are deterministic; they do not separately maximize each marginal.",
      "No mulligan, actual rules, timing, colors, stack, recurrence, opponent model, production node, score, Bracket or predicted win turn is inferred."],
  };
}
