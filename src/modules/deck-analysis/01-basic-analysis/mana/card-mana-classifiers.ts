import { MANA_COLORS, MANA_COLOR_BITS, type ManaColor } from "@/lib/tier0/mana";
import { type SnapshotCard } from "@/lib/workflow/contracts";
import {
  analyzeCardFaces,
  classifyLandEntryProfile as crClassifyLandEntryProfile,
  computeManaCostMv,
  computeThreeTierManaValues,
  extractMinSpreeModeCost,
  getCurveDisplayCost,
  getEffectiveCastableCost,
  isAlwaysTappedLand as crIsAlwaysTappedLand,
  isFetchLandCard as crIsFetchLandCard,
  isUtilityAlwaysTappedLand as crIsUtilityAlwaysTappedLand,
  type CastableCostInput,
  type CurveDisplayCost,
  type EffectiveCastableCost,
  type LandEntryProfile,
  type LandEntrySpeed,
  type ThreeTierManaValues,
} from "@/modules/data-foundation/cr-rules";
import { type ColorRecord, type SituationalCostProfile } from "./mana-contracts";

export {
  computeManaCostMv,
  computeThreeTierManaValues,
  extractMinSpreeModeCost,
  getCurveDisplayCost,
  getEffectiveCastableCost,
  type CastableCostInput,
  type CurveDisplayCost,
  type EffectiveCastableCost,
  type ThreeTierManaValues,
};

export function isBounceLand(card: SnapshotCard): boolean {
  const text = card.faceData[0]?.oracleText ?? card.oracleText ?? "";
  return /\breturn a land you control to its owner['’]s hand\b/i.test(text);
}

export function emptyColors(): ColorRecord {
  return { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 };
}

export function isFrontLand(card: SnapshotCard): boolean {
  return analyzeCardFaces(card).frontIsLand;
}

export function isMdfcBackLand(card: SnapshotCard): boolean {
  return analyzeCardFaces(card).isMdfcBackLand;
}

export function getLandFace(card: SnapshotCard) {
  if (isMdfcBackLand(card)) {
    return (
      card.faceData.slice(1).find((f) => /\bLand\b/.test(f.typeLine.split("—")[0])) ??
      card.faceData[0]
    );
  }
  return card.faceData[0];
}

export type ParsedManaPipOption = {
  pips: number[];
  extraGeneric: number;
  manaValueDelta: number;
};

export type ParsedManaRequirements = {
  demand: ColorRecord;
  pipOptions: ParsedManaPipOption[];
  effectiveGeneric: number;
};

/**
 * Parse mana cost into exact pip requirements, treating Phyrexian `{C/P}` as optional
 * (0 mana pip when life can be paid, tracked in demand at 0.5) and `{2/C}` as `{C}` (saves 1 total mana vs MV 2)
 * or `{2}` generic (adds +1 extraGeneric relative to the colored branch).
 */
export function parseManaCostV2(cost: string | null): ParsedManaRequirements {
  const demand = emptyColors();
  let options: ParsedManaPipOption[] = [{ pips: [], extraGeneric: 0, manaValueDelta: 0 }];
  let effectiveGeneric = 0;

  const symbols = cost?.match(/\{([^}]+)\}/g) ?? [];
  for (const wrapped of symbols) {
    const sym = wrapped.slice(1, -1).toUpperCase();
    if (/^\d+$/.test(sym)) {
      effectiveGeneric += Number(sym);
      continue;
    }
    if (sym === "X" || sym === "Y" || sym === "Z") continue;

    const parts = sym.split("/");
    const colors = parts.filter((p): p is ManaColor => MANA_COLORS.includes(p as ManaColor));

    if (parts.length === 1 && colors.length === 1) {
      demand[colors[0]] += 1;
      options = options.map((o) => ({ ...o, pips: [...o.pips, MANA_COLOR_BITS[colors[0]]] }));
      continue;
    }

    if (colors.length === 1 && parts.includes("P")) {
      demand[colors[0]] += 0.5;
      const withPip = options.map((o) => ({ ...o, pips: [...o.pips, MANA_COLOR_BITS[colors[0]]] }));
      options = [...options, ...withPip];
      continue;
    }

    if (colors.length === 1 && parts.includes("2")) {
      demand[colors[0]] += 0.5;
      const bit = MANA_COLOR_BITS[colors[0]];
      const withPip = options.map((o) => ({
        pips: [...o.pips, bit],
        extraGeneric: o.extraGeneric,
        manaValueDelta: o.manaValueDelta - 1,
      }));
      const withGeneric = options.map((o) => ({
        pips: [...o.pips],
        extraGeneric: o.extraGeneric + 1,
        manaValueDelta: o.manaValueDelta,
      }));
      options = [...withPip, ...withGeneric];
      continue;
    }

    if (colors.length > 1) {
      let req = 0;
      for (const c of colors) {
        demand[c] += 1 / colors.length;
        req |= MANA_COLOR_BITS[c];
      }
      options = options.map((o) => ({ ...o, pips: [...o.pips, req] }));
    }
  }

  const unique = new Map<string, ParsedManaPipOption>();
  for (const opt of options) {
    const sorted = [...opt.pips].sort((a, b) => a - b);
    const key = `${sorted.join(",")}|${opt.extraGeneric}`;
    if (!unique.has(key)) {
      unique.set(key, {
        pips: sorted,
        extraGeneric: opt.extraGeneric,
        manaValueDelta: opt.manaValueDelta,
      });
    }
    if (unique.size >= 16) break;
  }

  return { demand, pipOptions: [...unique.values()], effectiveGeneric };
}

export type EntrySpeed = LandEntrySpeed;
export type { LandEntryProfile };

export function isFetchLand(card: SnapshotCard): boolean {
  return crIsFetchLandCard(card);
}

/**
 * Classify a land's INHERENT entry speed from the actual land face via CR 614.1d single source of truth.
 */
export function classifyLandEntryProfile(card: SnapshotCard): LandEntryProfile {
  return crClassifyLandEntryProfile(card);
}

export function isAlwaysTappedLandCard(card: SnapshotCard): boolean {
  return crIsAlwaysTappedLand(card);
}

/**
 * Identify always-tapped lands that intentionally trade entry tempo for real functional utility
 * via CR 602/605/614 structural exclusion (zero brittle keyword allowlists).
 */
export function isUtilityAlwaysTappedLandCard(card: SnapshotCard): boolean {
  return crIsUtilityAlwaysTappedLand(card);
}

export type FetchableLandTarget = {
  oracleId: string;
  quantity: number;
  subtypes: Set<string>;
  isBasic: boolean;
  colorMask: number;
};

export function fetchableTargetsAndMask(
  card: SnapshotCard,
  fetchableTargets: readonly FetchableLandTarget[],
  wastesCount: number,
): { mask: number; targetCount: number; matchedOracleIds: string[] } {
  const text = card.faceData[0]?.oracleText ?? card.oracleText ?? "";
  const basicMap: Array<[RegExp, string]> = [
    [/\bPlains\b/i, "Plains"],
    [/\bIsland\b/i, "Island"],
    [/\bSwamp\b/i, "Swamp"],
    [/\bMountain\b/i, "Mountain"],
    [/\bForest\b/i, "Forest"],
  ];

  const requestedSubtypes = new Set<string>();
  for (const [regex, subtype] of basicMap) {
    if (regex.test(text)) requestedSubtypes.add(subtype);
  }
  const searchesBasicLand = /\bbasic land\b/i.test(text);
  const searchesBasicLandType = /\bbasic land type\b/i.test(text);
  const requiresBasicSubtype = /\bbasic\s+(?:Plains|Island|Swamp|Mountain|Forest)\b/i.test(text);

  let mask = 0;
  let targetCount = 0;
  const matchedOracleIds: string[] = [];
  for (const target of fetchableTargets) {
    if (target.oracleId === card.oracleId) continue;
    let matches = false;
    if (searchesBasicLand && !searchesBasicLandType) {
      matches = target.isBasic;
    } else if (searchesBasicLandType) {
      matches = [...target.subtypes].some(
        (s) =>
          s === "Plains" || s === "Island" || s === "Swamp" || s === "Mountain" || s === "Forest",
      );
    }
    if (!matches && requestedSubtypes.size > 0) {
      if (!requiresBasicSubtype || target.isBasic) {
        for (const req of requestedSubtypes) {
          if (target.subtypes.has(req)) {
            matches = true;
            break;
          }
        }
      }
    }
    if (matches) {
      // A fetchland fetching a dual/shock/triome/surveil land supplies ALL colors that land can produce (color-fixing bitmask union).
      mask |= target.colorMask;
      targetCount += target.quantity;
      matchedOracleIds.push(target.oracleId);
    }
  }

  if (searchesBasicLand && !searchesBasicLandType && wastesCount > 0) {
    mask |= MANA_COLOR_BITS.C;
  }

  return { mask, targetCount, matchedOracleIds };
}

export function landColorMask(
  card: SnapshotCard,
  identity: Set<string>,
  deckLandColorsMask = 0,
): number {
  let mask = 0;
  for (const c of card.producedMana) {
    if (MANA_COLORS.includes(c as ManaColor) && (c === "C" || identity.has(c))) {
      mask |= MANA_COLOR_BITS[c as ManaColor];
    }
  }
  if (mask === 0 && !isFetchLand(card)) {
    const landFace = getLandFace(card);
    const text = landFace?.oracleText ?? card.oracleText ?? "";
    if (
      /\bchoose\s+a\s+basic\s+land\s+type\b|\badd\s+one\s+mana\s+of\s+any\s+color\b/i.test(text)
    ) {
      for (const c of identity) {
        if (MANA_COLORS.includes(c as ManaColor)) mask |= MANA_COLOR_BITS[c as ManaColor];
      }
      if (mask === 0) mask = MANA_COLOR_BITS.C;
    } else if (/\bcopy\s+of\s+any\s+land\b/i.test(text)) {
      mask = deckLandColorsMask || MANA_COLOR_BITS.C;
    }
  }
  return mask;
}

export const COLOR_WORD_TO_CODE: Readonly<Record<string, ManaColor>> = {
  white: "W",
  blue: "U",
  black: "B",
  red: "R",
  green: "G",
};

export type SelfAlternativeCostMode =
  | { kind: "pitch-cards"; color: ManaColor; count: number; targetTurn: number }
  | { kind: "commander-controlled"; targetTurn: number }
  | { kind: "sacrifice-creature"; color: ManaColor | null; targetTurn: number };

export function detectSelfAlternativeCost(
  card: SnapshotCard,
  minCommanderTargetTurn: number,
): SelfAlternativeCostMode | null {
  const text = card.faceData[0]?.oracleText ?? card.oracleText ?? "";
  if (!text) return null;

  // 1. Pitch colored cards from hand (Force of Will, Force of Negation, Commandeer, Misdirection, Snapback, Pitch Elementals).
  const pitchMatch =
    /\bexile\s+(a|an|one|two)\s+(white|blue|black|red|green)\s+cards?\s+from\s+your\s+hand\s+rather\s+than\s+pay\s+this\s+spell['’]s\s+mana\s+cost\b/i.exec(
      text,
    );
  if (pitchMatch) {
    const count = pitchMatch[1].toLowerCase() === "two" ? 2 : 1;
    const color = COLOR_WORD_TO_CODE[pitchMatch[2].toLowerCase()];
    if (color) return { kind: "pitch-cards", color, count, targetTurn: 1 };
  }

  // 2. Commander-controlled free spells (Fierce Guardianship, Deflecting Swat, Deadly Rollick, Flawless Maneuver, Obscuring Haze).
  if (
    /\bif\s+you\s+control\s+a\s+commander,\s+you\s+may\s+cast\s+this\s+spell\s+without\s+paying\s+its\s+mana\s+cost\b/i.test(
      text,
    )
  ) {
    return { kind: "commander-controlled", targetTurn: Math.max(1, minCommanderTargetTurn) };
  }

  // 3. Sacrifice a nontoken colored creature (Flare of Denial / Cultivation / Duplication / Fortitude / Malice).
  const sacMatch =
    /\bsacrifice\s+a\s+(?:nontoken\s+)?(white|blue|black|red|green)?\s*creature\s+rather\s+than\s+pay\s+this\s+spell['’]s\s+mana\s+cost\b/i.exec(
      text,
    );
  if (sacMatch) {
    const color = sacMatch[1] ? (COLOR_WORD_TO_CODE[sacMatch[1].toLowerCase()] ?? null) : null;
    return { kind: "sacrifice-creature", color, targetTurn: 2 };
  }

  return null;
}

export type FastManaLandInfo = {
  isFastManaLand: true;
  kind: "unconditional-multi-mana" | "pregame-acceleration";
  /** Extra mana beyond a standard 1-mana land drop (e.g., Ancient Tomb = +1, Crystal Vein = +0.8, Gemstone Caverns = +0.75). */
  extraManaBonus: number;
  oneShotSacrifice: boolean;
};

/**
 * Principled MTG detector for Fast Mana Lands:
 * 1. Pregame acceleration lands that enter the battlefield before Turn 1 (e.g. Gemstone Caverns).
 * 2. Untapped lands with a 0-mana-cost tap ability unconditionally producing >= 2 mana immediately
 *    (e.g. Ancient Tomb, City of Traitors, Crystal Vein, Mishra's Workshop).
 * Strictly excludes tapped bounce lands (Azorius Chancery), land-count-gated lands (Temple of the False God),
 * board-scaling big-mana lands (Gaea's Cradle, Nykthos, Cabal Coffers), and narrow tribal-only lands (Eldrazi Temple).
 */
export function classifyFastManaLand(card: {
  typeLine?: string;
  oracleText?: string | null;
  faceData?: ReadonlyArray<{ typeLine?: string | null; oracleText?: string | null }>;
  faces?: ReadonlyArray<{ cardTypes?: readonly string[]; oracleText?: string | null }>;
}): FastManaLandInfo | null {
  const frontFace = card.faceData?.[0];
  const factFront = card.faces?.[0];
  const frontIsLand = factFront
    ? Boolean(factFront.cardTypes?.includes("Land"))
    : /\bLand\b/.test((frontFace?.typeLine ?? card.typeLine ?? "").split("—")[0]);
  if (!frontIsLand) return null;

  const rawMultiline = (
    frontFace?.oracleText ??
    factFront?.oracleText ??
    card.oracleText ??
    ""
  ).trim();
  if (!rawMultiline) return null;
  const rawText = stripManaReminder(rawMultiline);
  if (!rawText) return null;

  // 1. Pregame acceleration land (e.g. Gemstone Caverns)
  if (
    /\bin\s+your\s+opening\s+hand\b[^.\n]*\bbegin\s+the\s+game\s+with\b[^.\n]*\b(?:on|onto)\s+the\s+battlefield\b/i.test(
      rawText,
    )
  ) {
    return {
      isFastManaLand: true,
      kind: "pregame-acceleration",
      extraManaBonus: 0.75,
      oneShotSacrifice: false,
    };
  }

  // Exclude bounce lands and unconditional enters-tapped lands.
  if (/\breturn\s+a\s+land\s+you\s+control\s+to\s+its\s+owner['’]s\s+hand\b/i.test(rawText))
    return null;
  const sentences = rawText
    .split(/\r?\n|(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const entersAlwaysTapped = sentences.some(
    (s) =>
      /\benter(?:s)?(?:\s+the\s+battlefield)?\s+tapped\b/i.test(s) &&
      !/\bunless\b|\bif\s+you\b|\byou\s+may\s+pay\b/i.test(s),
  );
  if (entersAlwaysTapped) return null;

  // 2. Inspect individual activated lines (split BEFORE collapsing newlines!) for `{T}[, ...]: Add {X}{Y}...`
  // with >= 2 immediate mana and no mana-payment cost (Ancient Tomb, City of Traitors, Crystal Vein, Mishra's Workshop).
  const lines = rawMultiline
    .split(/\r?\n/)
    .map((l) => stripManaReminder(l))
    .filter(Boolean);
  for (const line of lines) {
    const colonIdx = line.indexOf(":");
    if (colonIdx <= 0) continue;
    const costPart = line.slice(0, colonIdx);
    const effectPart = line.slice(colonIdx + 1);
    if (!/\{T\}/i.test(costPart)) continue;
    // Exclude mana-filtering / paid activations like `{2}, {T}: Add ...` or hybrid `{R/W}, {T}: Add ...`
    // (Shadowmoor/Eventide filter lands net 0 extra mana!), storage-counter depletion lands,
    // and lands that require sacrificing/exiling/tapping OTHER permanents (e.g. Phyrexian Tower: "Sacrifice a creature",
    // Lake of the Dead: "Sacrifice a Swamp"). Self-sacrifice (Crystal Vein: "Sacrifice this land") remains allowed.
    if (/\{(?:\d+|[WUBRGCXS](?:\/[WUBRGC2P])?)\}/i.test(costPart)) continue;
    if (/\bremove\b[^:]*\bcounters?\b/i.test(costPart)) continue;
    if (/\bsacrifice\s+(?:a|an|one|two|three|\d+)\s+(?!this\s+land\b)/i.test(costPart)) continue;
    if (
      /\bsacrifice\s+another\b|\bexile\s+[^:]*from\b|\btap\s+(?:an?\s+untapped|another)\b/i.test(
        costPart,
      )
    )
      continue;
    // Exclude conditional land-count gates ("Activate only if you control five or more lands", Temple of the False God)
    // and dynamic scaling ("for each", Gaea's Cradle / Nykthos / Cabal Coffers).
    if (/\bactivate\s+only\s+if\b|\bif\s+you\s+control\b|\bfor\s+each\b/i.test(effectPart))
      continue;
    // Exclude narrow creature-subtype-only mana lands (Eldrazi Temple), while allowing broad Artifact mana (Mishra's Workshop).
    if (
      /\bspend\s+this\s+mana\s+only\b/i.test(effectPart) &&
      !/\bartifact\s+spells?\b/i.test(effectPart)
    )
      continue;

    const addManaSymbols = effectPart.match(/\badd\s+((?:\{[WUBRGC]\})+)/i);
    let produced = 0;
    if (addManaSymbols) {
      produced = (addManaSymbols[1].match(/\{[WUBRGC]\}/gi) ?? []).length;
    } else if (/\badd\s+three\s+mana\b/i.test(effectPart)) {
      produced = 3;
    } else if (/\badd\s+two\s+mana\b/i.test(effectPart)) {
      produced = 2;
    }
    if (produced >= 2) {
      const oneShot = /\bsacrifice\s+(?:this\s+land|~)\b/i.test(costPart);
      const artifactOnly = /\bartifact\s+spells?\b/i.test(effectPart);
      const rawExtra = produced - 1;
      const bonus = oneShot
        ? rawExtra * 0.8
        : artifactOnly
          ? Math.min(1.5, rawExtra * 0.75)
          : rawExtra;
      return {
        isFastManaLand: true,
        kind: "unconditional-multi-mana",
        extraManaBonus: Math.round(bonus * 100) / 100,
        oneShotSacrifice: oneShot,
      };
    }
  }
  return null;
}

/**
 * Principled MTG definition of nonland Fast Mana & Rituals (NOT restricted to 0-1 MV):
 * 1. Any nonland spell or permanent that, on the turn it is cast/played, can immediately produce
 *    mana >= its casting mana value (Sol Ring, Mana Vault, Chrome Mox, Lotus Petal, Grim Monolith,
 *    Dark Ritual, Seething Song, Jeska's Will, Tinder Wall, Wild Cantor, Reckless Barbarian,
 *    _____ Goblin, Treasonous Ogre, Carpet of Flowers).
 * 2. 1-MV mana dorks (Birds of Paradise, Delighted Halfling, Llanowar Elves, Orcish Lumberjack)
 *    that accelerate Turn-2 deployment without combat-damage or multi-turn storage gates.
 *
 * Strictly EXCLUDED: Wayfarer's Bauble (1+2 for tapped land), Ragavan (combat-damage gated),
 *   Charming Scoundrel / Wily Goblin (2 MV for 1 Treasure = net -1), Jeweled Amulet (stored charge),
 *   Mana Drain (next main phase delayed mana), Deadly Dispute (2 MV for 1 Treasure = net -1),
 *   Arcane Signet / 2-MV rocks (2 MV for 1 mana).
 */
export function isTrueFastManaProducer(
  producer: {
    manaValue: number;
    isCreature: boolean;
    hasHaste: boolean;
    consumesSource: boolean;
    netManaAmount: number;
  },
  card?: {
    typeLine?: string;
    oracleText?: string | null;
    faceData?: ReadonlyArray<{ typeLine?: string | null; oracleText?: string | null }>;
    faces?: ReadonlyArray<{ cardTypes?: readonly string[]; oracleText?: string | null }>;
  },
): boolean {
  if (producer.netManaAmount <= 0) return false;
  const frontFace = card?.faceData?.[0];
  const factFront = card?.faces?.[0];
  const frontIsLand = factFront
    ? Boolean(factFront.cardTypes?.includes("Land"))
    : Boolean(card && /\bLand\b/.test((frontFace?.typeLine ?? card.typeLine ?? "").split("—")[0]));
  if (frontIsLand) return false;

  const rawText = stripManaReminder(
    card?.faceData?.map((f) => f.oracleText ?? "").join("\n") ??
      card?.faces?.map((f) => f.oracleText ?? "").join("\n") ??
      card?.oracleText ??
      "",
  );

  // Exclude combat-damage / attack-gated, opponent-triggered, delayed next-phase (Mana Drain / Braid of Fire),
  // charge-storage (Jeweled Amulet), or delayed land-search ramp (Wayfarer's Bauble).
  if (
    /\bdeals?\s+combat\s+damage\b/i.test(rawText) ||
    /\bsearch\s+your\s+library\s+for\s+[^.\n]*\bland\b/i.test(rawText) ||
    /\bwhenever\s+(?:an?\s+)?opponent\b/i.test(rawText) ||
    /\bat\s+the\s+beginning\s+of\s+your\s+next\s+(?:main\s+phase|precombat\s+main\s+phase|upkeep)\b/i.test(
      rawText,
    ) ||
    /\bremove\s+a\s+charge\s+counter\b/i.test(rawText) ||
    /\bput\s+a\s+charge\s+counter\b[\s\S]*\bactivate\s+only\s+if\s+there\s+are\s+no\s+charge\s+counters\b/i.test(
      rawText,
    ) ||
    /\b(?:this\s+(?:artifact|creature|permanent)|~)\s+enters?(?:\s+the\s+battlefield)?\s+tapped\b/i.test(
      rawText,
    ) ||
    /\btapped\s+treasure\s+tokens?\b/i.test(rawText)
  ) {
    return false;
  }

  // 1-MV mana dorks (Birds of Paradise, Delighted Halfling, Llanowar Elves, Orcish Lumberjack) count as Fast Mana.
  if (producer.isCreature && producer.manaValue <= 1 && producer.netManaAmount >= 1) {
    return true;
  }

  // ETB mana bursts (_____ Goblin) and tapless activated mana abilities (Treasonous Ogre: Pay 3 life: Add {R})
  // are NOT delayed by summoning sickness.
  const hasTapManaAbility = /\{T\}[^:\n]*:[^.\n]*\badd\b/i.test(rawText);
  const isEtbOrTaplessBurstCreature =
    producer.isCreature &&
    (/\bwhen\s+[^.\n]*enters[^.\n]*\badd\b/i.test(rawText) ||
      (!hasTapManaAbility && /\bpay\s+\d+\s+life\s*:\s*add\b/i.test(rawText)));

  // Must be usable immediately on the turn played: non-creature, haste, consumesSource (Spirit Guides/Wild Cantor/Reckless Barbarian),
  // or ETB/tapless burst creature (_____ Goblin, Treasonous Ogre).
  const immediatelyUsable =
    !producer.isCreature ||
    producer.hasHaste ||
    producer.consumesSource ||
    isEtbOrTaplessBurstCreature;
  if (!immediatelyUsable) return false;

  // Immediate net output must be >= casting mana value (mana-positive or mana-neutral immediately).
  return producer.netManaAmount >= producer.manaValue;
}

export type SelfCostReductionSpec = {
  kind: SituationalCostProfile["kind"];
  scope: SituationalCostProfile["scope"];
  reductionPerUnit: number;
  fixedReduction?: number;
  canReduceColoredPips?: boolean;
  ruleSnippet: string;
};

export function stripManaReminder(text: string): string {
  let out = text;
  let prev = "";
  while (out !== prev) {
    prev = out;
    out = out.replace(/\([^()]*\)/g, " ");
  }
  return out.replace(/\s+/g, " ").trim();
}

export function formatReducedManaCost(
  printedCost: string | null,
  reduction: number,
  canReduceColoredPips = false,
): string {
  if (!printedCost) return "{0}";
  const symbols = printedCost.match(/\{([^}]+)\}/g) ?? [];
  let generic = 0;
  const coloredParts: string[] = [];
  for (const wrapped of symbols) {
    const inner = wrapped.slice(1, -1).toUpperCase();
    if (/^\d+$/.test(inner)) {
      generic += Number(inner);
    } else {
      coloredParts.push(wrapped);
    }
  }
  const applied = Math.max(0, reduction);
  const remainingGeneric = Math.max(0, generic - applied);
  const leftoverForColored = canReduceColoredPips ? Math.max(0, applied - generic) : 0;
  const remainingColored =
    leftoverForColored > 0 ? coloredParts.slice(leftoverForColored) : coloredParts;
  if (remainingGeneric === 0 && remainingColored.length === 0) return "{0}";
  return `${remainingGeneric > 0 ? `{${remainingGeneric}}` : ""}${remainingColored.join("")}`;
}

/**
 * General deterministic detector for self-cost-reduction spells (e.g. Blasphemous Act, Vanquish the Horde,
 * Treasure Cruise, Dig Through Time, Ghalta, Affinity, Delve, Convoke, Improvise, Undaunted).
 * Always preserves colored pip floors and distinguishes all-players battlefield scope vs controller-only scope.
 */
export function detectSelfCostReduction(card: SnapshotCard): SelfCostReductionSpec | null {
  const rawText = card.faceData[0]?.oracleText ?? card.oracleText ?? "";
  if (!rawText) return null;
  const cleaned = stripManaReminder(rawText);
  const effectiveCast = getEffectiveCastableCost(card);
  const cost = effectiveCast.manaCost ?? card.faceData[0]?.manaCost ?? card.manaCost;
  const { effectiveGeneric } = parseManaCostV2(cost);
  const hasConvokeText =
    card.keywords.some((k) => k.toLowerCase() === "convoke") ||
    /(?:^|\n|\.)\s*(?:[a-z][a-z\s'-]+,\s*)*convoke(?:\s*$|\s*[\n.,(])/im.test(rawText);
  if (effectiveGeneric < 2 && !(hasConvokeText && effectiveCast.manaValue >= 2)) return null;

  // 1. Explicit "This spell costs {N} less to cast for each ..."
  const forEachMatch =
    /\bthis\s+spell\s+costs?\s+\{(\d+)\}\s+less\s+to\s+cast\s+for\s+each\s+([^.\n]+)/i.exec(
      cleaned,
    );
  if (forEachMatch) {
    const reductionPerUnit = Math.max(1, Number(forEachMatch[1]));
    const clause = forEachMatch[2].trim();
    const snippet = `Costs {${reductionPerUnit}} less for each ${clause}`;
    if (
      /\bopponent\b/i.test(clause) &&
      !/\b(?:creature|permanent|artifact|enchantment|card)\b/i.test(clause)
    ) {
      return {
        kind: "opponents-count",
        scope: "opponents",
        reductionPerUnit,
        ruleSnippet: snippet,
      };
    }
    if (/\btime\s+you['’]ve\s+cast\s+(?:a|your)\s+commander\b/i.test(clause)) {
      return {
        kind: "commander-casts",
        scope: "controller",
        reductionPerUnit,
        ruleSnippet: snippet,
      };
    }
    if (/\bin\s+all\s+graveyards\b/i.test(clause)) {
      return {
        kind: "graveyard-cards",
        scope: "all-players",
        reductionPerUnit,
        ruleSnippet: snippet,
      };
    }
    if (/\bin\s+your\s+graveyard\b/i.test(clause)) {
      return {
        kind: "graveyard-cards",
        scope: "controller",
        reductionPerUnit,
        ruleSnippet: snippet,
      };
    }
    const isControllerOnly = /\byou\s+control\b|\byou\s+own\b|\bin\s+your\s+hand\b/i.test(clause);
    if (/\bcreature\b/i.test(clause) && !isControllerOnly) {
      return {
        kind: "battlefield-creatures",
        scope: "all-players",
        reductionPerUnit,
        ruleSnippet: snippet,
      };
    }
    if (isControllerOnly) {
      return {
        kind: "controller-permanents",
        scope: "controller",
        reductionPerUnit,
        ruleSnippet: snippet,
      };
    }
    return {
      kind: "battlefield-permanents",
      scope: "all-players",
      reductionPerUnit,
      ruleSnippet: snippet,
    };
  }

  // 2. "This spell costs {X} less to cast, where X is ..."
  const whereXMatch =
    /\bthis\s+spell\s+costs?\s+\{X\}\s+less\s+to\s+cast,\s*where\s+X\s+is\s+([^.\n]+)/i.exec(
      cleaned,
    );
  if (whereXMatch) {
    const clause = whereXMatch[1].trim();
    const isControllerOnly = /\byou\s+control\b|\byour\b/i.test(clause);
    return {
      kind: /\bgraveyard\b/i.test(clause)
        ? "graveyard-cards"
        : isControllerOnly
          ? "controller-permanents"
          : "battlefield-permanents",
      scope: isControllerOnly ? "controller" : "all-players",
      reductionPerUnit: 1,
      ruleSnippet: `Costs {X} less where X is ${clause}`,
    };
  }

  // 3. Keyword self-reductions: Affinity, Delve, Convoke, Improvise, Undaunted.
  // Strictly distinguish INNATE keywords on this spell from static abilities that GRANT the keyword to OTHER spells
  // (e.g., Dazzling Theater: "Creature spells you cast have convoke", Inspiring Statuary: "Nonartifact spells you cast have improvise").
  const keywords = card.keywords.map((k) => k.toLowerCase());
  const hasOwnReductionKeyword = (kw: string): boolean => {
    const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const grantedRx = new RegExp(
      `\\b(?:spells?\\s+(?:you\\s+cast\\s+)?|cards?\\s+|creatures?\\s+)[^.\\n]*\\b(?:have|has|gain|gains)\\s+(?:[^.\\n]*\\band\\s+)?${escaped}\\b`,
      "i",
    );
    const standaloneRx = new RegExp(
      `(?:^|\\n|\\.)\\s*(?:[a-z][a-z\\s'-]+,\\s*)*${escaped}(?:\\s+for\\s+[a-z\\s-]+)?(?:\\s*$|\\s*[\\n.,(])`,
      "im",
    );
    // Use rawText (with newlines preserved, reminder text stripped per-line) so standalone keyword lines stay distinguishable.
    const lineCleaned = rawText
      .split(/\r?\n/)
      .map((line) => stripManaReminder(line))
      .filter(Boolean)
      .join("\n");
    const isStandalone = standaloneRx.test(lineCleaned);
    const isGrantedToOthers = grantedRx.test(lineCleaned);
    if (isGrantedToOthers && !isStandalone) return false;
    return keywords.includes(kw.toLowerCase()) || isStandalone;
  };

  if (hasOwnReductionKeyword("undaunted")) {
    return {
      kind: "opponents-count",
      scope: "opponents",
      reductionPerUnit: 1,
      ruleSnippet: "Undaunted (costs {1} less for each opponent)",
    };
  }
  if (hasOwnReductionKeyword("delve")) {
    return {
      kind: "graveyard-cards",
      scope: "controller",
      reductionPerUnit: 1,
      ruleSnippet: "Delve (each card exiled from your graveyard pays {1})",
    };
  }
  if (hasOwnReductionKeyword("affinity")) {
    const aff =
      /(?:^|\n)\s*(?:[a-z][a-z\s'-]+,\s*)*affinity\s+for\s+([a-z\s-]+)/im
        .exec(rawText)?.[1]
        ?.trim() ?? "permanents";
    return {
      kind: "controller-permanents",
      scope: "controller",
      reductionPerUnit: 1,
      ruleSnippet: `Affinity for ${aff} (your permanents only)`,
    };
  }
  if (hasOwnReductionKeyword("convoke")) {
    return {
      kind: "controller-permanents",
      scope: "controller",
      reductionPerUnit: 1,
      canReduceColoredPips: true,
      ruleSnippet: "Convoke (your creatures can pay generic or matching colored mana)",
    };
  }
  if (hasOwnReductionKeyword("improvise")) {
    return {
      kind: "controller-permanents",
      scope: "controller",
      reductionPerUnit: 1,
      ruleSnippet: "Improvise (your artifacts can help pay generic mana)",
    };
  }

  // 4. Conditional fixed generic reduction ("This spell costs {N} less to cast if/as long as ...")
  const fixedMatch =
    /\bthis\s+spell\s+costs?\s+\{(\d+)\}\s+less\s+to\s+cast\s+(?:if|as\s+long\s+as)\s+([^.\n]+)/i.exec(
      cleaned,
    );
  if (fixedMatch) {
    const amt = Math.max(1, Number(fixedMatch[1]));
    return {
      kind: "conditional-fixed",
      scope: "controller",
      reductionPerUnit: amt,
      fixedReduction: amt,
      ruleSnippet: `Costs {${amt}} less if ${fixedMatch[2].trim()}`,
    };
  }

  return null;
}

/** Convolve an N-bin discrete probability distribution [P(0), P(1), ..., P(>=N-1)] with a Bernoulli(p) event of magnitude `delta`. */
export function convolveBonus(dist: number[], p: number, delta: number): number[] {
  if (p <= 0 || delta <= 0) return dist;
  const maxIdx = dist.length - 1;
  const clampedP = Math.min(0.98, Math.max(0, p));
  const step = Math.min(maxIdx, Math.max(1, Math.round(delta)));
  const next = new Array<number>(dist.length).fill(0);
  for (let k = 0; k <= maxIdx; k += 1) {
    next[k] += dist[k] * (1 - clampedP);
    const dest = Math.min(maxIdx, k + step);
    next[dest] += dist[k] * clampedP;
  }
  return next;
}

/**
 * Compute D-12@2.1.0 mana analysis with:
 * - Separate front-face vs MDFC back-face land accounting (no self-counting on castability)
 * - Accurate land-face entry speed classification & probabilistic untapper discounting
 * - Full fetchland color-fixing bitmask union without falsely zeroing valid fetchlands
 * - Discrete Poisson-Binomial producer/cost-reduction acceleration + early draw engine velocity
 * - Self-controlled alternative casting cost evaluation (pitch spells, commander-free spells, creature-sacrifice Flares)
 */
