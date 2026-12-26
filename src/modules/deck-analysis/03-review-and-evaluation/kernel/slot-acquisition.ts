/** Sampling is uniform without replacement. Each observed physical card may fill one required slot. */
export const SLOT_ACCESS_POLICY = {
  version: "SlotAccessPolicy@1",
  maximumSlots: 8,
  maximumStates: 100_000,
  maximumTransitions: 1_000_000,
} as const;

type AccessCard = { oracleId: string; copies: number; slotMask: number };
type SlotAccessInput = {
  librarySize: number;
  draws: number;
  slotCount: number;
  cards: readonly AccessCard[];
  maximumStates?: number;
  maximumTransitions?: number;
};

function choose(n: number, k: number) {
  if (k < 0 || k > n) return 0;
  const small = Math.min(k, n - k);
  let value = 1;
  for (let i = 1; i <= small; i++) value *= (n - small + i) / i;
  return value;
}

function createSlotReachability(slotCount: number) {
  const fullMask = (1 << slotCount) - 1;
  const bits = Array.from({ length: fullMask + 1 }, (_, i) => BigInt(1) << BigInt(i));
  const full = bits[fullMask];
  const transitionCache = new Map<string, bigint>();
  function allocate(reachable: bigint, mask: number, count: number) {
    if (mask === 0 || count === 0 || reachable === full) return reachable;
    const key = reachable + ":" + mask + ":" + count;
    const cached = transitionCache.get(key);
    if (cached !== undefined) return cached;
    let result = reachable;
    for (let card = 0; card < Math.min(count, slotCount); card++) {
      let next = result;
      for (let occupied = 0; occupied <= fullMask; occupied++) {
        if ((result & bits[occupied]) === BigInt(0)) continue;
        for (let bit = 1; bit <= fullMask; bit <<= 1) {
          if (mask & bit && !(occupied & bit)) next |= bits[occupied | bit];
        }
      }
      if ((next & full) !== BigInt(0)) {
        result = full;
        break;
      }
      if (next === result) break;
      result = next;
    }
    transitionCache.set(key, result);
    return result;
  }
  const viableCache = new Map<number, bigint>();
  function viableMask(remainingMask: number): bigint {
    const cached = viableCache.get(remainingMask);
    if (cached !== undefined) return cached;
    let mask = BigInt(0);
    for (let occupied = 0; occupied <= fullMask; occupied++) {
      if ((occupied | remainingMask) === fullMask) mask |= bits[occupied];
    }
    viableCache.set(remainingMask, mask);
    return mask;
  }
  return {
    empty: bits[0],
    full,
    allocate,
    viableMask,
    complete: (value: bigint) => (value & full) !== BigInt(0),
  };
}

export function calculateSlotAccess(input: SlotAccessInput) {
  const { librarySize, draws, slotCount, cards } = input;
  const maximumStates = input.maximumStates ?? SLOT_ACCESS_POLICY.maximumStates;
  const maximumTransitions = input.maximumTransitions ?? SLOT_ACCESS_POLICY.maximumTransitions;
  if (
    ![librarySize, draws, slotCount, maximumStates, maximumTransitions].every(
      Number.isSafeInteger,
    ) ||
    librarySize < 1 ||
    librarySize > 100 ||
    draws < 0 ||
    draws > librarySize ||
    slotCount < 0 ||
    slotCount > SLOT_ACCESS_POLICY.maximumSlots ||
    maximumStates < 1 ||
    maximumTransitions < 1
  ) {
    throw new Error("Unsupported slot access population or budget");
  }
  const fullMask = (1 << slotCount) - 1;
  const identities = new Set<string>(),
    grouped = new Map<number, number>();
  let physicalCopies = 0;
  for (const card of cards) {
    if (!card.oracleId || identities.has(card.oracleId))
      throw new Error("Duplicate or missing slot access identity");
    identities.add(card.oracleId);
    if (
      !Number.isSafeInteger(card.copies) ||
      card.copies < 1 ||
      !Number.isSafeInteger(card.slotMask) ||
      card.slotMask < 0 ||
      card.slotMask > fullMask
    )
      throw new Error("Invalid slot access card");
    physicalCopies += card.copies;
    grouped.set(card.slotMask, (grouped.get(card.slotMask) ?? 0) + card.copies);
  }
  if (physicalCopies > librarySize) throw new Error("Slot access population exceeds library");
  grouped.set(0, (grouped.get(0) ?? 0) + librarySize - physicalCopies);
  const groups = [...grouped.entries()].filter(([, count]) => count > 0).sort(([a], [b]) => b - a);
  const { empty, full, allocate } = createSlotReachability(slotCount);
  type State = { drawn: number; reachable: bigint; ways: number };
  let states = new Map<string, State>([["0:1", { drawn: 0, reachable: empty, ways: 1 }]]);
  let visitedStates = 1,
    transitions = 0,
    processedCopies = 0;
  for (const [mask, copies] of groups) {
    processedCopies += copies;
    const remainingCopies = librarySize - processedCopies;
    const next = new Map<string, State>();
    for (const state of states.values()) {
      const minimum = Math.max(0, draws - state.drawn - remainingCopies);
      for (let selected = minimum; selected <= Math.min(copies, draws - state.drawn); selected++) {
        if (++transitions > maximumTransitions)
          throw new Error("Slot access transition budget exceeded");
        const reachable = allocate(state.reachable, mask, selected);
        const drawn = state.drawn + selected;
        const key = drawn + ":" + reachable;
        const ways = state.ways * choose(copies, selected);
        const previous = next.get(key);
        if (previous) previous.ways += ways;
        else {
          if (++visitedStates > maximumStates) throw new Error("Slot access state budget exceeded");
          next.set(key, { drawn, reachable, ways });
        }
      }
    }
    states = next;
  }
  let successes = 0;
  for (const state of states.values()) {
    if (state.drawn === draws && (state.reachable & full) !== BigInt(0)) successes += state.ways;
  }
  return {
    policyVersion: SLOT_ACCESS_POLICY.version,
    probability: Math.max(0, Math.min(1, successes / choose(librarySize, draws))),
    visitedStates,
    transitions,
  };
}

/** The bounds refer to the declared one-source/one-slot access model.
 * The readiness coefficient is heuristic and does not become an independent game event.
 */
export function calculateSlotAccessBounds(
  input: Omit<SlotAccessInput, "cards"> & {
    directCards: readonly AccessCard[];
    tutors: readonly AccessCard[];
    readinessDiscount: number;
  },
) {
  if (
    !Number.isFinite(input.readinessDiscount) ||
    input.readinessDiscount < 0 ||
    input.readinessDiscount > 1
  ) {
    throw new Error("Invalid tutor readiness coefficient");
  }
  const cards = new Map<string, AccessCard>();
  for (const card of [...input.directCards, ...input.tutors]) {
    const previous = cards.get(card.oracleId);
    if (previous && previous.copies !== card.copies)
      throw new Error("Physical source quantity mismatch");
    cards.set(card.oracleId, { ...card, slotMask: card.slotMask | (previous?.slotMask ?? 0) });
  }
  const lower = calculateSlotAccess({ ...input, cards: input.directCards });
  const upper = calculateSlotAccess({ ...input, cards: [...cards.values()] });
  return {
    lowerBound: lower.probability,
    upperBound: upper.probability,
    estimate:
      lower.probability +
      input.readinessDiscount * Math.max(0, upper.probability - lower.probability),
    estimateKind: "uncalibrated-readiness-interpolation" as const,
    policyVersion: SLOT_ACCESS_POLICY.version,
    visitedStates: lower.visitedStates + upper.visitedStates,
  };
}

export const TUTOR_ACCESS_POLICY = {
  version: "TutorAccessPolicy@1",
  minimum: 0.5,
  maximum: 0.88,
  manaPenalty: 0.04,
  sorceryPenalty: 0.02,
  topDelayPenalty: 0.06,
  repeatableSetupPenalty: 0.02,
} as const;

export function tutorReadinessDiscount(mode: {
  mana: number;
  destination: "hand" | "battlefield" | "library-top";
  instant: boolean;
  repeatable: boolean;
}) {
  if (!Number.isFinite(mode.mana) || mode.mana < 0) throw new Error("Invalid tutor mana");
  const value =
    TUTOR_ACCESS_POLICY.maximum -
    mode.mana * TUTOR_ACCESS_POLICY.manaPenalty -
    (mode.instant ? 0 : TUTOR_ACCESS_POLICY.sorceryPenalty) -
    (mode.destination === "library-top" ? TUTOR_ACCESS_POLICY.topDelayPenalty : 0) -
    (mode.repeatable ? TUTOR_ACCESS_POLICY.repeatableSetupPenalty : 0);
  return Math.max(TUTOR_ACCESS_POLICY.minimum, Math.min(TUTOR_ACCESS_POLICY.maximum, value));
}

export function boundDependentAccessUnion(first: number, second: number, intersection?: number) {
  if (![first, second].every((value) => Number.isFinite(value) && value >= 0 && value <= 1)) {
    throw new Error("Invalid dependent access marginal");
  }
  const lower = Math.max(first, second),
    upper = Math.min(1, first + second);
  if (intersection === undefined) return { lower, estimate: lower, upper };
  if (
    !Number.isFinite(intersection) ||
    intersection < Math.max(0, first + second - 1) - 1e-12 ||
    intersection > Math.min(first, second) + 1e-12
  )
    throw new Error("Invalid access intersection");
  const exact = Math.max(0, Math.min(1, first + second - intersection));
  return { lower: exact, estimate: exact, upper: exact };
}

/** Bounds on a union when only its marginal inputs are available. The input
 * model's assumptions still apply; this supplies no missing state intersection. */
export function boundAccessEventUnion(marginals: readonly number[]) {
  if (marginals.some((value) => !Number.isFinite(value) || value < 0 || value > 1)) {
    throw new Error("Invalid access event marginal");
  }
  const lower = Math.max(0, ...marginals);
  const upper = Math.min(
    1,
    marginals.reduce((sum, value) => sum + value, 0),
  );
  return { lower, estimate: lower, upper };
}

export const ACCESS_EVENT_POLICY = {
  version: "PhysicalAccessEventsPolicy@1",
  maximumEvents: 32,
  maximumStates: 100_000,
  maximumTransitions: 1_000_000,
} as const;
export type PhysicalAccessEvent = {
  eventId: string;
  slotCount: number;
  cards: readonly AccessCard[];
};

/** Route events are alternative witnesses on the SAME sampled hand. One source
 * fills one slot within a route, but may witness a different slot in another
 * hypothetical route. This does not mean both routes execute using it twice. */
export function calculateSlotAccessEvents(input: {
  librarySize: number;
  draws: number;
  events: readonly PhysicalAccessEvent[];
  combination: "any" | "all";
  maximumStates?: number;
  maximumTransitions?: number;
}) {
  const { librarySize, draws, events, combination } = input;
  const maximumStates = input.maximumStates ?? ACCESS_EVENT_POLICY.maximumStates;
  const maximumTransitions = input.maximumTransitions ?? ACCESS_EVENT_POLICY.maximumTransitions;
  if (
    ![librarySize, draws, maximumStates, maximumTransitions].every(Number.isSafeInteger) ||
    librarySize < 1 ||
    librarySize > 100 ||
    draws < 0 ||
    draws > librarySize ||
    maximumStates < 1 ||
    maximumTransitions < 1 ||
    !["any", "all"].includes(combination) ||
    events.length < 1 ||
    events.length > ACCESS_EVENT_POLICY.maximumEvents
  )
    throw new Error("Unsupported access event population or budget");
  const eventIds = new Set<string>();
  const physical = new Map<string, { copies: number; masks: number[] }>();
  const machines = events.map((event, eventIndex) => {
    if (!event.eventId || eventIds.has(event.eventId))
      throw new Error("Duplicate or missing access event identity");
    eventIds.add(event.eventId);
    if (
      !Number.isSafeInteger(event.slotCount) ||
      event.slotCount < 0 ||
      event.slotCount > SLOT_ACCESS_POLICY.maximumSlots
    )
      throw new Error("Unsupported event slots");
    const fullMask = (1 << event.slotCount) - 1;
    const ids = new Set<string>();
    for (const card of event.cards) {
      if (!card.oracleId || ids.has(card.oracleId))
        throw new Error("Duplicate access source identity within event");
      ids.add(card.oracleId);
      if (
        !Number.isSafeInteger(card.copies) ||
        card.copies < 1 ||
        !Number.isSafeInteger(card.slotMask) ||
        card.slotMask < 0 ||
        card.slotMask > fullMask
      )
        throw new Error("Invalid event source");
      const previous = physical.get(card.oracleId);
      if (previous && previous.copies !== card.copies)
        throw new Error("Physical source quantity differs between events");
      const source = previous ?? { copies: card.copies, masks: events.map(() => 0) };
      source.masks[eventIndex] = card.slotMask;
      physical.set(card.oracleId, source);
    }
    return createSlotReachability(event.slotCount);
  });
  const population = [...physical.values()].reduce((sum, source) => sum + source.copies, 0);
  if (population > librarySize) throw new Error("Access event population exceeds library");
  const grouped = new Map<string, { masks: number[]; copies: number }>();
  for (const source of [
    ...physical.values(),
    { copies: librarySize - population, masks: events.map(() => 0) },
  ]) {
    if (source.copies <= 0) continue;
    const key = source.masks.join(",");
    const previous = grouped.get(key);
    grouped.set(key, { masks: source.masks, copies: source.copies + (previous?.copies ?? 0) });
  }
  const complete = (reachable: readonly bigint[]) => {
    const done = reachable.map((value, index) => machines[index].complete(value));
    return combination === "any" ? done.some(Boolean) : done.every(Boolean);
  };
  type State = { drawn: number; reachable: bigint[]; success: boolean; ways: number };
  const initial = machines.map((machine) => machine.empty);
  let states = new Map<string, State>([
    ["initial", { drawn: 0, reachable: initial, success: complete(initial), ways: 1 }],
  ]);
  let visitedStates = 1,
    transitions = 0,
    processed = 0;
  // Targeted source groups first lets successful union states collapse early
  // and provably impossible events prune to 0n as soon as bottleneck slots pass.
  const groups = [...grouped.values()].sort(
    (a, b) =>
      b.masks.filter(Boolean).length - a.masks.filter(Boolean).length ||
      a.masks.join(",").localeCompare(b.masks.join(",")),
  );
  // Precompute exact future slot coverage per group so dead subsets/events collapse
  // without changing the exact probability.
  const suffixMasks: number[][] = Array.from({ length: groups.length }, () =>
    events.map(() => 0),
  );
  for (let g = groups.length - 2; g >= 0; g--) {
    for (let i = 0; i < events.length; i++) {
      suffixMasks[g][i] = suffixMasks[g + 1][i] | groups[g + 1].masks[i];
    }
  }
  const viableAfterGroup: bigint[][] = suffixMasks.map((rem) =>
    rem.map((mask, index) => machines[index].viableMask(mask)),
  );
  for (let g = 0; g < groups.length; g++) {
    const group = groups[g];
    const viableBits = viableAfterGroup[g];
    processed += group.copies;
    const remaining = librarySize - processed;
    const next = new Map<string, State>();
    for (const state of states.values()) {
      const minimum = Math.max(0, draws - state.drawn - remaining);
      for (let count = minimum; count <= Math.min(group.copies, draws - state.drawn); count++) {
        if (++transitions > maximumTransitions)
          throw new Error("Access event transition budget exceeded");
        let reachable = state.success
          ? []
          : state.reachable.map((value, index) =>
              value === BigInt(0)
                ? BigInt(0)
                : machines[index].allocate(value, group.masks[index], count),
            );
        const success = state.success || complete(reachable);
        if (!success) {
          reachable = reachable.map((value, index) => value & viableBits[index]);
          const dead =
            combination === "any"
              ? reachable.every((value) => value === BigInt(0))
              : reachable.some((value) => value === BigInt(0));
          if (dead) continue;
        }
        const drawn = state.drawn + count;
        const key = drawn + ":" + (success ? "success" : reachable.join(","));
        const ways = state.ways * choose(group.copies, count);
        const previous = next.get(key);
        if (previous) previous.ways += ways;
        else {
          if (++visitedStates > maximumStates)
            throw new Error("Access event state budget exceeded");
          next.set(key, { drawn, reachable: success ? [] : reachable, success, ways });
        }
      }
    }
    states = next;
  }
  const successful = [...states.values()]
    .filter((state) => state.drawn === draws && state.success)
    .reduce((sum, state) => sum + state.ways, 0);
  return {
    policyVersion: ACCESS_EVENT_POLICY.version,
    combination,
    probability: Math.max(0, Math.min(1, successful / choose(librarySize, draws))),
    visitedStates,
    transitions,
  };
}
