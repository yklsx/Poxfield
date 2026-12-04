import { describe, expect, it } from "vitest";
import * as deckDomain from "@/lib/deck";

type ManaColor = "W" | "U" | "B" | "R" | "G" | "C";
type ManaCard = {
  name: string;
  quantity: number;
  cmc: number;
  mana_cost: string | null;
  color_identity: string[];
  type_line: string;
  oracle_text: string | null;
  produced_mana: string[];
};

type ManaApi = {
  MANA_COLOR_BITS: Record<ManaColor, number>;
  hypergeometricAtLeast: (
    population: number,
    successes: number,
    draws: number,
    atLeast: number
  ) => number;
  parseManaCost: (cost: string | null) => {
    demand: Record<ManaColor, number>;
    pipRequirements: number[];
  };
  calculateLandReadiness: (input: {
    populationSize: number;
    drawCount: number;
    landMasks: number[];
    manaValue: number;
    pipRequirements: number[];
  }) => number;
  analyzeManaBase: (commanders: ManaCard[], mainboard: ManaCard[]) => {
    landCount: number;
    slowLandCount: number;
    flexibleLandCount: number;
    auxiliaryProducerCount: number;
    pipDensity: number;
    pipDemand: Record<ManaColor, number>;
    landSources: Record<ManaColor, number>;
    auxiliarySources: Record<ManaColor, number>;
    coverage: Record<ManaColor, { ratio: number | null }>;
    landDrops: { turn: number; probability: number }[];
    cards: { name: string; quantity: number; targetTurn: number; onCurveProbability: number; timeline: number[] }[];
  };
};

const missingNumber = () => -1;
const missingObject = () => ({
  demand: { W: -1, U: -1, B: -1, R: -1, G: -1, C: -1 },
  pipRequirements: [],
});
const missingAnalysis = () => ({
  landCount: -1,
  slowLandCount: -1,
  flexibleLandCount: -1,
  auxiliaryProducerCount: -1,
  pipDensity: -1,
  pipDemand: { W: -1, U: -1, B: -1, R: -1, G: -1, C: -1 },
  landSources: { W: -1, U: -1, B: -1, R: -1, G: -1, C: -1 },
  auxiliarySources: { W: -1, U: -1, B: -1, R: -1, G: -1, C: -1 },
  coverage: {
    W: { ratio: null }, U: { ratio: null }, B: { ratio: null },
    R: { ratio: null }, G: { ratio: null }, C: { ratio: null },
  },
  landDrops: [],
  cards: [],
});

const api = deckDomain as unknown as Partial<ManaApi>;
const bits = api.MANA_COLOR_BITS ?? { W: 1, U: 2, B: 4, R: 8, G: 16, C: 32 };
const hypergeometricAtLeast = api.hypergeometricAtLeast ?? missingNumber;
const parseManaCost = api.parseManaCost ?? missingObject;
const calculateLandReadiness = api.calculateLandReadiness ?? missingNumber;
const analyzeManaBase = api.analyzeManaBase ?? missingAnalysis;

describe("hypergeometricAtLeast", () => {
  it("matches a hand-calculated four-card example", () => {
    expect(hypergeometricAtLeast(4, 2, 2, 1)).toBeCloseTo(5 / 6, 10);
  });

  it("matches the published Commander benchmark for 38 lands", () => {
    expect(hypergeometricAtLeast(99, 38, 9, 2)).toBeCloseTo(0.925, 3);
  });

  it("returns exactly one when zero successes are required", () => {
    expect(hypergeometricAtLeast(98, 38, 10, 0)).toBe(1);
    expect(hypergeometricAtLeast(98, 38, 17, 0)).toBe(1);
  });
});

describe("parseManaCost", () => {
  it("separates fixed, hybrid, Phyrexian and two-brid pip demand", () => {
    const result = parseManaCost("{2}{W}{U/B}{G/P}{2/R}{C}");

    expect(result.demand).toEqual({ W: 1, U: 0.5, B: 0.5, R: 0.5, G: 0.5, C: 1 });
    expect(result.pipRequirements).toEqual([bits.W, bits.U | bits.B, bits.C]);
  });
});

describe("calculateLandReadiness", () => {
  it("does not let one dual land pay both colored pips", () => {
    const result = calculateLandReadiness({
      populationSize: 2,
      drawCount: 2,
      landMasks: [bits.W | bits.U, bits.C],
      manaValue: 2,
      pipRequirements: [bits.W, bits.U],
    });

    expect(result).toBe(0);
  });

  it("accepts two independently assignable colored sources", () => {
    const result = calculateLandReadiness({
      populationSize: 2,
      drawCount: 2,
      landMasks: [bits.W, bits.U],
      manaValue: 2,
      pipRequirements: [bits.W, bits.U],
    });

    expect(result).toBe(1);
  });

  it("collapses colors that are irrelevant to the spell before enumerating hands", () => {
    const landMasks = Array.from({ length: 25 }, (_, index) => index + 1);
    const startedAt = performance.now();
    const result = calculateLandReadiness({
      populationSize: 25,
      drawCount: 12,
      landMasks,
      manaValue: 3,
      pipRequirements: [],
    });

    expect(result).toBe(1);
    expect(performance.now() - startedAt).toBeLessThan(100);
  }, 15_000);
});

describe("analyzeManaBase", () => {
  it("counts fetch access, flexible lands, slow lands and auxiliary producers separately", () => {
    const commanders: ManaCard[] = [{
      name: "Esper Commander",
      quantity: 1,
      cmc: 3,
      mana_cost: "{W}{U}{B}",
      color_identity: ["W", "U", "B"],
      type_line: "Legendary Creature",
      oracle_text: null,
      produced_mana: [],
    }];
    const mainboard: ManaCard[] = [
      {
        name: "Plains", quantity: 2, cmc: 0, mana_cost: null,
        color_identity: ["W"], type_line: "Basic Land — Plains",
        oracle_text: "{T}: Add {W}.", produced_mana: ["W"],
      },
      {
        name: "Island", quantity: 1, cmc: 0, mana_cost: null,
        color_identity: ["U"], type_line: "Basic Land — Island",
        oracle_text: "{T}: Add {U}.", produced_mana: ["U"],
      },
      {
        name: "Polluted Delta", quantity: 1, cmc: 0, mana_cost: null,
        color_identity: [], type_line: "Land",
        oracle_text: "{T}, Pay 1 life, Sacrifice this land: Search your library for an Island or Swamp card, put it onto the battlefield, then shuffle.",
        produced_mana: [],
      },
      {
        name: "Command Tower", quantity: 1, cmc: 0, mana_cost: null,
        color_identity: ["W", "U", "B"], type_line: "Land",
        oracle_text: "{T}: Add one mana of any color in your commander's color identity.",
        produced_mana: ["W", "U", "B", "R", "G"],
      },
      {
        name: "Temple", quantity: 1, cmc: 0, mana_cost: null,
        color_identity: ["W"], type_line: "Land",
        oracle_text: "This land enters tapped. {T}: Add {W}.", produced_mana: ["W"],
      },
      {
        name: "Arcane Signet", quantity: 1, cmc: 2, mana_cost: "{2}",
        color_identity: ["W", "U", "B"], type_line: "Artifact",
        oracle_text: "{T}: Add one mana of any color in your commander's color identity.",
        produced_mana: ["W", "U", "B", "R", "G"],
      },
      {
        name: "Esper Charm", quantity: 1, cmc: 3, mana_cost: "{W}{U}{B}",
        color_identity: ["W", "U", "B"], type_line: "Instant",
        oracle_text: null, produced_mana: [],
      },
    ];

    const result = analyzeManaBase(commanders, mainboard);

    expect(result.landCount).toBe(6);
    expect(result.slowLandCount).toBe(1);
    expect(result.flexibleLandCount).toBe(2);
    expect(result.auxiliaryProducerCount).toBe(1);
    expect(result.pipDensity).toBeCloseTo(0.75, 10);
    expect(result.landSources).toEqual({ W: 4, U: 3, B: 2, R: 0, G: 0, C: 0 });
    expect(result.auxiliarySources).toEqual({ W: 1, U: 1, B: 1, R: 0, G: 0, C: 0 });
    expect(result.pipDemand).toEqual({ W: 2, U: 2, B: 2, R: 0, G: 0, C: 0 });
    expect(result.coverage.W.ratio).toBeCloseTo(4 / 3, 10);
    expect(result.landDrops.find((point) => point.turn === 3)?.probability).toBeGreaterThan(0);
    expect(result.cards.find((card) => card.name === "Esper Commander")?.targetTurn).toBe(3);
    expect(result.cards.find((card) => card.name === "Esper Commander")?.quantity).toBe(1);
    expect(result.cards.every((card) => card.timeline.every((value, index, values) => index === 0 || value >= values[index - 1]))).toBe(true);
  });

  it("treats a modal double-faced spell with a land back as a land source", () => {
    const result = analyzeManaBase([], [{
      name: "Sea Gate Restoration // Sea Gate, Reborn",
      quantity: 1,
      cmc: 7,
      mana_cost: "{4}{U}{U}{U}",
      color_identity: ["U"],
      type_line: "Sorcery // Land",
      oracle_text: "Draw cards. // Sea Gate, Reborn enters tapped.",
      produced_mana: ["U"],
    }]);

    expect(result.landCount).toBe(1);
    expect(result.landSources.U).toBe(1);
    expect(result.pipDemand.U).toBe(0);
  });
});
