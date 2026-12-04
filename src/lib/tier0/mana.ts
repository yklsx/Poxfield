export const MANA_COLORS = ["W", "U", "B", "R", "G", "C"] as const;

export type ManaColor = (typeof MANA_COLORS)[number];

export const MANA_COLOR_BITS: Record<ManaColor, number> = {
  W: 1,
  U: 2,
  B: 4,
  R: 8,
  G: 16,
  C: 32,
};

export type ManaCard = {
  name: string;
  quantity: number;
  cmc: number;
  layout?: string;
  mana_cost: string | null;
  color_identity: string[];
  type_line: string;
  oracle_text: string | null;
  produced_mana: string[];
};

type ColorRecord = Record<ManaColor, number>;

export type ManaAnalysis = {
  landCount: number;
  slowLandCount: number;
  flexibleLandCount: number;
  auxiliaryProducerCount: number;
  pipDensity: number;
  pipDemand: ColorRecord;
  landSources: ColorRecord;
  auxiliarySources: ColorRecord;
  coverage: Record<ManaColor, {
    demandShare: number;
    productionShare: number;
    ratio: number | null;
  }>;
  landDrops: { turn: number; probability: number }[];
  cards: {
    name: string;
    quantity: number;
    targetTurn: number;
    onCurveProbability: number;
    timeline: number[];
  }[];
};

function emptyColors(): ColorRecord {
  return { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 };
}

function choose(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  const smaller = Math.min(k, n - k);
  let result = 1;
  for (let i = 1; i <= smaller; i += 1) {
    result *= (n - smaller + i) / i;
  }
  return result;
}

export function hypergeometricAtLeast(
  population: number,
  successes: number,
  draws: number,
  atLeast: number
): number {
  if (population < 0 || successes < 0 || successes > population) return 0;
  const sample = Math.max(0, Math.min(draws, population));
  const minimum = Math.max(0, atLeast);
  if (minimum === 0) return 1;
  const denominator = choose(population, sample);
  if (denominator === 0) return minimum === 0 ? 1 : 0;

  let probability = 0;
  for (let hits = minimum; hits <= Math.min(successes, sample); hits += 1) {
    probability +=
      (choose(successes, hits) * choose(population - successes, sample - hits)) /
      denominator;
  }
  return Math.min(1, probability);
}

export function parseManaCost(cost: string | null): {
  demand: ColorRecord;
  pipRequirements: number[];
} {
  const demand = emptyColors();
  const pipRequirements: number[] = [];
  const symbols = cost?.match(/\{([^}]+)\}/g) ?? [];

  for (const wrapped of symbols) {
    const symbol = wrapped.slice(1, -1).toUpperCase();
    const parts = symbol.split("/");
    const colors = parts.filter((part): part is ManaColor =>
      MANA_COLORS.includes(part as ManaColor)
    );

    if (parts.length === 1 && colors.length === 1) {
      demand[colors[0]] += 1;
      pipRequirements.push(MANA_COLOR_BITS[colors[0]]);
      continue;
    }

    if (colors.length > 0 && (parts.includes("P") || parts.includes("2"))) {
      for (const color of colors) demand[color] += 0.5;
      continue;
    }

    if (colors.length > 1) {
      let requirement = 0;
      for (const color of colors) {
        demand[color] += 1 / colors.length;
        requirement |= MANA_COLOR_BITS[color];
      }
      pipRequirements.push(requirement);
    }
  }

  return { demand, pipRequirements };
}

type ReachablePipAssignments = Set<bigint>;

function addLandToAssignments(
  reachable: ReachablePipAssignments,
  landMask: number,
  requirements: number[]
): ReachablePipAssignments {
  const next = new Set(reachable);
  for (const assignment of reachable) {
    for (let pipIndex = 0; pipIndex < requirements.length; pipIndex += 1) {
      const pipBit = BigInt(1) << BigInt(pipIndex);
      if ((assignment & pipBit) === BigInt(0) && (requirements[pipIndex] & landMask) !== 0) {
        next.add(assignment | pipBit);
      }
    }
  }
  return next;
}

function assignmentSignature(reachable: ReachablePipAssignments): string {
  return Array.from(reachable)
    .sort((left, right) => left < right ? -1 : left > right ? 1 : 0)
    .map((assignment) => assignment.toString(36))
    .join(",");
}

export function calculateLandReadiness(input: {
  populationSize: number;
  drawCount: number;
  landMasks: number[];
  manaValue: number;
  pipRequirements: number[];
}): number {
  const population = Math.max(0, input.populationSize);
  const sample = Math.min(Math.max(0, input.drawCount), population);
  const requirementMask = input.pipRequirements.reduce((mask, requirement) => mask | requirement, 0);
  const landMasks = input.landMasks
    .slice(0, population)
    .map((mask) => mask & requirementMask);
  const nonlands = population - landMasks.length;
  const requiredLands = Math.max(0, Math.ceil(input.manaValue));
  if (input.pipRequirements.length === 0) {
    return hypergeometricAtLeast(population, landMasks.length, sample, requiredLands);
  }
  const denominator = choose(population, sample);
  if (denominator === 0) return requiredLands === 0 ? 1 : 0;

  const groups = new Map<number, number>();
  for (const mask of landMasks) groups.set(mask, (groups.get(mask) ?? 0) + 1);
  type AssignmentState = {
    selectedLandCount: number;
    reachable: ReachablePipAssignments;
    weight: number;
  };
  const initialReachable = new Set<bigint>([BigInt(0)]);
  let states = new Map<string, AssignmentState>([["0|0", {
    selectedLandCount: 0,
    reachable: initialReachable,
    weight: 1,
  }]]);
  const transitionCache = new Map<string, ReachablePipAssignments>();

  for (const [mask, count] of groups) {
    const nextStates = new Map<string, AssignmentState>();
    for (const state of states.values()) {
      const baseSignature = assignmentSignature(state.reachable);
      const maxSelected = Math.min(count, sample - state.selectedLandCount);
      for (let amount = 0; amount <= maxSelected; amount += 1) {
        const transitionKey = `${baseSignature}|${mask}|${amount}`;
        let reachable = transitionCache.get(transitionKey);
        if (!reachable) {
          reachable = state.reachable;
          for (let copy = 0; copy < amount; copy += 1) {
            reachable = addLandToAssignments(reachable, mask, input.pipRequirements);
          }
          transitionCache.set(transitionKey, reachable);
        }
        const selectedLandCount = state.selectedLandCount + amount;
        const signature = assignmentSignature(reachable);
        const key = `${selectedLandCount}|${signature}`;
        const weight = state.weight * choose(count, amount);
        const existing = nextStates.get(key);
        if (existing) existing.weight += weight;
        else nextStates.set(key, { selectedLandCount, reachable, weight });
      }
    }
    states = nextStates;
  }

  const fullAssignment = (BigInt(1) << BigInt(input.pipRequirements.length)) - BigInt(1);
  let successfulHands = 0;
  for (const state of states.values()) {
    const nonlandsDrawn = sample - state.selectedLandCount;
    if (
      nonlandsDrawn < 0 ||
      nonlandsDrawn > nonlands ||
      state.selectedLandCount < requiredLands ||
      !state.reachable.has(fullAssignment)
    ) continue;
    successfulHands += state.weight * choose(nonlands, nonlandsDrawn);
  }
  return Math.min(1, successfulHands / denominator);
}

function bitCount(mask: number): number {
  let count = 0;
  for (let value = mask; value > 0; value >>= 1) count += value & 1;
  return count;
}

function isLand(card: ManaCard): boolean {
  const faceTypes = card.type_line
    .split("//")
    .map((face) => face.trim().toLowerCase());
  if (faceTypes[0]?.includes("land")) return true;

  // Only modal DFCs let their back face be chosen and played from the library.
  // A transform/meld back face may be a land, but it is not a land card there.
  if (card.layout === "modal_dfc") {
    return faceTypes.slice(1).some((face) => face.includes("land"));
  }

  // Preserve callers that predate layout metadata while workflow snapshots use
  // the layout-aware path above.
  return card.layout === undefined && faceTypes.some((face) => face.includes("land"));
}

function cardSourceMask(card: ManaCard, identity: Set<string>): number {
  let mask = 0;
  for (const color of card.produced_mana) {
    if (MANA_COLORS.includes(color as ManaColor) && (color === "C" || identity.has(color))) {
      mask |= MANA_COLOR_BITS[color as ManaColor];
    }
  }

  const oracle = card.oracle_text ?? "";
  if (/search your library/i.test(oracle)) {
    const basicTypes: [RegExp, ManaColor][] = [
      [/\bPlains\b/i, "W"],
      [/\bIsland\b/i, "U"],
      [/\bSwamp\b/i, "B"],
      [/\bMountain\b/i, "R"],
      [/\bForest\b/i, "G"],
    ];
    for (const [pattern, color] of basicTypes) {
      if (pattern.test(oracle) && identity.has(color)) mask |= MANA_COLOR_BITS[color];
    }
    if (/basic land (?:card|type)/i.test(oracle)) {
      for (const color of identity) {
        if (color in MANA_COLOR_BITS) mask |= MANA_COLOR_BITS[color as ManaColor];
      }
    }
  }
  return mask;
}

function addMaskSources(target: ColorRecord, mask: number, quantity: number): void {
  for (const color of MANA_COLORS) {
    if ((mask & MANA_COLOR_BITS[color]) !== 0) target[color] += quantity;
  }
}

export function analyzeManaBase(commanders: ManaCard[], mainboard: ManaCard[]): ManaAnalysis {
  const identity = new Set(commanders.flatMap((card) => card.color_identity));
  if (identity.size === 0) {
    for (const card of [...commanders, ...mainboard]) {
      for (const color of card.color_identity) identity.add(color);
    }
  }

  const pipDemand = emptyColors();
  const landSources = emptyColors();
  const auxiliarySources = emptyColors();
  const landMasks: number[] = [];
  let landCount = 0;
  let slowLandCount = 0;
  let flexibleLandCount = 0;
  let auxiliaryProducerCount = 0;

  const spells = [...commanders, ...mainboard.filter((card) => !isLand(card))];
  for (const card of spells) {
    const parsed = parseManaCost(card.mana_cost);
    for (const color of MANA_COLORS) pipDemand[color] += parsed.demand[color] * card.quantity;
  }

  for (const card of mainboard) {
    const mask = cardSourceMask(card, identity);
    if (isLand(card)) {
      landCount += card.quantity;
      for (let i = 0; i < card.quantity; i += 1) landMasks.push(mask);
      addMaskSources(landSources, mask, card.quantity);
      if (bitCount(mask) >= 2) flexibleLandCount += card.quantity;
      if (/enters (?:the battlefield )?tapped/i.test(card.oracle_text ?? "")) {
        slowLandCount += card.quantity;
      }
    } else if (mask !== 0) {
      addMaskSources(auxiliarySources, mask, card.quantity);
      auxiliaryProducerCount += card.quantity;
    }
  }

  const totalDemand = MANA_COLORS.reduce((sum, color) => sum + pipDemand[color], 0);
  const totalManaValue = spells.reduce((sum, card) => sum + card.cmc * card.quantity, 0);
  const totalProduction = MANA_COLORS.reduce((sum, color) => sum + landSources[color], 0);
  const coverage = Object.fromEntries(MANA_COLORS.map((color) => {
    const demandShare = totalDemand > 0 ? pipDemand[color] / totalDemand : 0;
    const productionShare = totalProduction > 0 ? landSources[color] / totalProduction : 0;
    return [color, {
      demandShare,
      productionShare,
      ratio: demandShare > 0 ? productionShare / demandShare : null,
    }];
  })) as ManaAnalysis["coverage"];

  const librarySize = mainboard.reduce((sum, card) => sum + card.quantity, 0);
  const landDrops = Array.from({ length: 5 }, (_, index) => {
    const turn = index + 1;
    return {
      turn,
      probability: hypergeometricAtLeast(librarySize, landCount, 7 + turn, turn),
    };
  });

  const cards = spells.map((card) => {
    const targetTurn = Math.max(1, Math.ceil(card.cmc));
    const requirements = parseManaCost(card.mana_cost).pipRequirements;
    const isCommander = commanders.includes(card);
    const populationSize = Math.max(0, librarySize - (isCommander ? 0 : 1));
    const timeline = Array.from({ length: 11 }, (_, turn) => {
      if (turn < targetTurn) return 0;
      return calculateLandReadiness({
        populationSize,
        drawCount: Math.min(populationSize, (isCommander ? 7 : 6) + turn),
        landMasks,
        manaValue: card.cmc,
        pipRequirements: requirements,
      });
    });
    return {
      name: card.name,
      quantity: card.quantity,
      targetTurn,
      onCurveProbability: timeline[targetTurn] ?? 0,
      timeline,
    };
  });

  return {
    landCount,
    slowLandCount,
    flexibleLandCount,
    auxiliaryProducerCount,
    pipDensity: totalManaValue > 0 ? totalDemand / totalManaValue : 0,
    pipDemand,
    landSources,
    auxiliarySources,
    coverage,
    landDrops,
    cards,
  };
}
