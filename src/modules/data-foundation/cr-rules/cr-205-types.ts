import {
  extractSubtypesFromTypeLine,
  frontTypeLineOf,
  normalizeRulesPunctuation,
  stripReminderText,
} from "./cr-text-utils";

/**
 * Frozen browser-safe snapshot parsed from CR 205.3i (`data/rules/MagicCompRules-2026-09-25.txt`).
 * Unit tests verify 100% parity against the pinned official rules file (`sourceSha256` & `excerptSha256`)
 * so any Comprehensive Rules update triggers an automatic test alert.
 */
export const CR_205_3I_RULE_SNAPSHOT = {
  ruleNumber: "205.3i",
  sourceVersion: "2026-09-25",
  sourceSha256: "8d860e451f20f38865b725b42d82feb714c725373dd8f3b32b8652b3eeb070ca",
  locator: "lines:1437-1437",
  excerptSha256: "4466319b890f79855f4bf43526da38123b1810526e9e41d043529cdf8a058158",
  allLandSubtypes: [
    "Cave",
    "Desert",
    "Forest",
    "Gate",
    "Island",
    "Lair",
    "Locus",
    "Mine",
    "Mountain",
    "Plains",
    "Planet",
    "Power-Plant",
    "Sphere",
    "Swamp",
    "Tower",
    "Town",
    "Urza's",
  ] as const,
  basicLandSubtypes: ["Forest", "Island", "Mountain", "Plains", "Swamp"] as const,
  nonbasicLandSubtypes: [
    "Cave",
    "Desert",
    "Gate",
    "Lair",
    "Locus",
    "Mine",
    "Planet",
    "Power-Plant",
    "Sphere",
    "Tower",
    "Town",
    "Urza's",
  ] as const,
} as const;

export type Cr2053iLandSubtype = (typeof CR_205_3I_RULE_SNAPSHOT.allLandSubtypes)[number];
export type Cr2053iBasicLandSubtype = (typeof CR_205_3I_RULE_SNAPSHOT.basicLandSubtypes)[number];
export type Cr2053iNonbasicLandSubtype =
  (typeof CR_205_3I_RULE_SNAPSHOT.nonbasicLandSubtypes)[number];

export const CR_205_3I_LAND_SUBTYPES: readonly Cr2053iLandSubtype[] =
  CR_205_3I_RULE_SNAPSHOT.allLandSubtypes;

export const CR_205_3I_BASIC_LAND_SUBTYPES: readonly Cr2053iBasicLandSubtype[] =
  CR_205_3I_RULE_SNAPSHOT.basicLandSubtypes;

export const CR_205_3I_NONBASIC_LAND_SUBTYPES: readonly Cr2053iNonbasicLandSubtype[] =
  CR_205_3I_RULE_SNAPSHOT.nonbasicLandSubtypes;

const ALL_LAND_SUBTYPE_CANONICAL = new Map<string, Cr2053iLandSubtype>(
  CR_205_3I_LAND_SUBTYPES.map((s) => [s.toLowerCase(), s]),
);
const NONBASIC_LAND_SUBTYPE_SET = new Set<string>(
  CR_205_3I_NONBASIC_LAND_SUBTYPES.map((s) => s.toLowerCase()),
);

/**
 * Pure parser for official CR 205.3i text ("The land types are ... Of that list, ... are the basic land types.").
 * Normalizes curly apostrophes (`Urza’s` -> `Urza's`) to match Scryfall type lines.
 */
export function parseCr2053iLandSubtypes(ruleText: string): {
  allLandSubtypes: string[];
  basicLandSubtypes: string[];
  nonbasicLandSubtypes: string[];
} {
  const normalized = normalizeRulesPunctuation(ruleText);
  const allMatch = /The land types are ([^.]+)\./i.exec(normalized);
  if (!allMatch?.[1]) {
    throw new Error("Unable to parse CR 205.3i land subtype list from rule text.");
  }
  const basicMatch = /Of that list,\s*([^.]+?)\s+are the basic land types\./i.exec(normalized);
  if (!basicMatch?.[1]) {
    throw new Error("Unable to parse CR 205.3i basic land subtype list from rule text.");
  }
  const splitList = (raw: string): string[] =>
    raw
      .replace(/,\s+and\s+/gi, ", ")
      .replace(/\s+and\s+/gi, ", ")
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);

  const allLandSubtypes = splitList(allMatch[1]);
  const basicLandSubtypes = splitList(basicMatch[1]);
  const basicSet = new Set(basicLandSubtypes.map((s) => s.toLowerCase()));
  const nonbasicLandSubtypes = allLandSubtypes.filter((s) => !basicSet.has(s.toLowerCase()));
  return { allLandSubtypes, basicLandSubtypes, nonbasicLandSubtypes };
}

export function canonicalLandSubtype(raw: string): Cr2053iLandSubtype | null {
  return ALL_LAND_SUBTYPE_CANONICAL.get(normalizeRulesPunctuation(raw).trim().toLowerCase()) ?? null;
}

export function isCr2053iLandSubtype(subtype: string): boolean {
  return canonicalLandSubtype(subtype) !== null;
}

export function isNonbasicLandSubtype(subtype: string): boolean {
  return NONBASIC_LAND_SUBTYPE_SET.has(normalizeRulesPunctuation(subtype).trim().toLowerCase());
}

export type LandTypeOverlayKind =
  | "all-land-types"
  | "all-basic-land-types"
  | "single-land-type";

export type LandTypeOverlayInfo = {
  kind: LandTypeOverlayKind;
  grantedSubtypes: readonly Cr2053iLandSubtype[];
};

export type LandRuleCardLike = {
  oracleId?: string;
  name?: string;
  quantity?: number;
  zone?: string;
  typeLine?: string | null;
  type_line?: string | null;
  oracleText?: string | null;
  oracle_text?: string | null;
  faces?: ReadonlyArray<{
    typeLine?: string | null;
    oracleText?: string | null;
    supertypes?: readonly string[];
    cardTypes?: readonly string[];
    subtypes?: readonly string[];
  }>;
  faceData?: ReadonlyArray<{
    typeLine?: string | null;
    oracleText?: string | null;
  }>;
};

function combinedOracleText(card: LandRuleCardLike): string {
  if (card.faces && card.faces.length > 0) {
    return card.faces.map((f) => f.oracleText ?? "").join("\n");
  }
  if (card.faceData && card.faceData.length > 0) {
    return card.faceData.map((f) => f.oracleText ?? "").join("\n");
  }
  return card.oracleText ?? card.oracle_text ?? "";
}

/**
 * Classify whether a card applies a battlefield land-type overlay:
 * - `"all-land-types"`: e.g. Omo, Queen of Vesuva ("... is every land type" / "all land types")
 * - `"all-basic-land-types"`: e.g. Dryad of the Ilysian Grove, Prismatic Omen, Overlord of the Hauntwoods
 * - `"single-land-type"`: e.g. Urborg, Tomb of Yawgmoth; Yavimaya, Cradle of Growth; Blood Moon
 */
export function classifyLandTypeOverlay(card: LandRuleCardLike): LandTypeOverlayInfo | null {
  const text = normalizeRulesPunctuation(stripReminderText(combinedOracleText(card)));
  if (!text) return null;

  // All land types (every CR 205.3i subtype, including nonbasic Gate/Desert/Cave/Locus/Urza's/etc.)
  if (
    /\b(?:is|are|becomes?|become|have|has)\s+(?:every|all)\s+land\s+types?\b/i.test(text) &&
    !/\b(?:every|all)\s+basic\s+land\s+types?\b/i.test(text)
  ) {
    return {
      kind: "all-land-types",
      grantedSubtypes: CR_205_3I_LAND_SUBTYPES,
    };
  }

  // All 5 basic land types (Dryad of the Ilysian Grove, Prismatic Omen, etc.)
  if (/\b(?:every|all)\s+basic\s+land\s+types?\b/i.test(text)) {
    return {
      kind: "all-basic-land-types",
      grantedSubtypes: CR_205_3I_BASIC_LAND_SUBTYPES,
    };
  }

  // Single basic land type global grant (Urborg, Yavimaya, Blood Moon, Harbinger of the Seas)
  const singleMatch =
    /\b(?:each\s+land|all\s+(?:nonbasic\s+)?lands|lands)\s+(?:is|are)\s+(?:an?\s+)?(Plains|Island|Swamp|Mountain|Forest)s?\b/i.exec(
      text,
    );
  if (singleMatch?.[1]) {
    const canon = canonicalLandSubtype(singleMatch[1]);
    if (canon) {
      return {
        kind: "single-land-type",
        grantedSubtypes: [canon],
      };
    }
  }

  return null;
}

/**
 * True when a card grants EVERY CR 205.3i land type (e.g. Omo, Queen of Vesuva with everything counters),
 * enabling nonbasic land-type payoffs (Locus, Gate, Urza's, Desert, Cave, Town, etc.) across the deck.
 */
export function hasUniversalLandTypeOverlay(card: LandRuleCardLike): boolean {
  return classifyLandTypeOverlay(card)?.kind === "all-land-types";
}

export type ActiveLandSubtypeTheme = {
  /** Canonical CR 205.3i nonbasic land subtype, "Snow", or "Urza's" (grouped Tron/Urza's). */
  subtype: Cr2053iNonbasicLandSubtype | "Snow";
  landCount: number;
  payoffOracleIds: string[];
  supportedByUniversalOverlay: boolean;
  /** True when the deck has enough lands + payoffs or density to treat these lands as theme-core. */
  isDedicatedTheme: boolean;
};

export type DeckLandSubtypeThemeDetection = {
  activeThemes: ActiveLandSubtypeTheme[];
  universalOverlayOracleIds: string[];
  protectedSubtypes: Set<string>;
  hasSnowTheme: boolean;
  hasAnyDedicatedTheme: boolean;
};

const NONBASIC_THEME_MIN_LANDS: Readonly<Partial<Record<Cr2053iNonbasicLandSubtype, number>>> = {
  Gate: 6,
  Desert: 5,
  Cave: 5,
  Locus: 2,
  "Urza's": 3,
  Mine: 1,
  "Power-Plant": 1,
  Tower: 1,
  Sphere: 4,
  Town: 5,
  Planet: 3,
  Lair: 3,
};

const TRON_SUBTYPES = new Set<string>(["Urza's", "Mine", "Power-Plant", "Tower"]);

function cardSubtypesAndSupertype(card: LandRuleCardLike): {
  isLand: boolean;
  isSnow: boolean;
  subtypes: string[];
} {
  const frontFace = card.faces?.[0];
  if (frontFace) {
    const cardTypes = frontFace.cardTypes ?? [];
    const supertypes = frontFace.supertypes ?? [];
    const rawTypeLine = frontFace.typeLine ?? card.typeLine ?? card.type_line ?? "";
    const isLand =
      cardTypes.length > 0
        ? cardTypes.includes("Land")
        : /\bLand\b/i.test(frontTypeLineOf(rawTypeLine).split("—")[0] ?? "");
    const isSnow =
      supertypes.length > 0
        ? supertypes.includes("Snow")
        : /\bSnow\b/i.test(frontTypeLineOf(rawTypeLine).split("—")[0] ?? "");
    const subtypes =
      frontFace.subtypes && frontFace.subtypes.length > 0
        ? [...frontFace.subtypes]
        : extractSubtypesFromTypeLine(frontTypeLineOf(rawTypeLine));
    return { isLand, isSnow, subtypes };
  }
  const rawTypeLine =
    card.faceData?.[0]?.typeLine ?? card.typeLine ?? card.type_line ?? "";
  const frontType = frontTypeLineOf(rawTypeLine);
  const left = frontType.split("—")[0] ?? "";
  return {
    isLand: /\bLand\b/i.test(left),
    isSnow: /\bSnow\b/i.test(left),
    subtypes: extractSubtypesFromTypeLine(frontType),
  };
}

function textReferencesLandSubtypePayoff(text: string, subtype: Cr2053iNonbasicLandSubtype): boolean {
  const normalized = normalizeRulesPunctuation(stripReminderText(text));
  if (!normalized) return false;
  if (subtype === "Urza's") {
    return /\bUrza's\s+(?:Mine|Power-Plant|Tower|land|lands)\b/i.test(normalized);
  }
  const escaped = subtype.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const plural = subtype.endsWith("s") ? escaped : `${escaped}s?`;
  return new RegExp(
    `\\b(?:for\\s+each|number\\s+of|control\\s+(?:a|an|two|three|four|five|six|seven|eight|nine|ten|\\d+)\\s+(?:or\\s+more\\s+)?|search\\s+your\\s+library\\s+for\\s+(?:a|an|up\\s+to\\s+\\w+\\s+)?|whenever\\s+(?:a|an|another)\\s+|untap\\s+(?:each|all|target)\\s+|reveal\\s+[^.\\n]*?)\\s*${plural}\\b|\\b${plural}\\s+(?:you\\s+control|in\\s+your\\s+graveyard|enter(?:s)?\\s+untapped|with\\s+different\\s+names)\\b`,
    "i",
  ).test(normalized);
}

function textReferencesSnowPayoff(text: string): boolean {
  const normalized = normalizeRulesPunctuation(stripReminderText(text));
  if (!normalized) return false;
  return (
    /\{S\}/.test(normalized) ||
    /\bsnow\s+(?:permanent|land|creature|mana|source|card)s?\b/i.test(normalized)
  );
}

/**
 * Generalized CR 205.3i land subtype theme detector covering all 12 nonbasic land subtypes
 * (Gate, Desert, Cave, Locus, Urza's/Mine/Power-Plant/Tower, Sphere, Town, Planet, Lair),
 * Snow land themes, and universal land-type overlay commanders (e.g. Omo, Queen of Vesuva).
 */
export function detectActiveLandSubtypeThemes(
  deckFacts: ReadonlyArray<LandRuleCardLike>,
  synergyGroups?: ReadonlyArray<{
    specificity?: "focused" | "deck-wide";
    event?: string;
    target?: { oracleId: string };
    memberCards?: ReadonlyArray<{ oracleId: string }>;
  }>,
): DeckLandSubtypeThemeDetection {
  const landCountBySubtype = new Map<Cr2053iNonbasicLandSubtype, number>();
  const payoffOraclesBySubtype = new Map<Cr2053iNonbasicLandSubtype, Set<string>>();
  const universalOverlayOracleIds: string[] = [];
  let hasCommanderUniversalOverlay = false;

  let snowLandCount = 0;
  const snowPayoffOracles = new Set<string>();

  for (const card of deckFacts) {
    const qty = card.quantity ?? 1;
    const oid = card.oracleId ?? card.name ?? "";
    const { isLand, isSnow, subtypes } = cardSubtypesAndSupertype(card);
    const fullText = combinedOracleText(card);

    if (hasUniversalLandTypeOverlay(card)) {
      if (oid) universalOverlayOracleIds.push(oid);
      if (card.zone === "command") hasCommanderUniversalOverlay = true;
    }

    if (isLand) {
      if (isSnow) snowLandCount += qty;
      for (const st of subtypes) {
        const canon = canonicalLandSubtype(st);
        if (canon && isNonbasicLandSubtype(canon)) {
          landCountBySubtype.set(
            canon as Cr2053iNonbasicLandSubtype,
            (landCountBySubtype.get(canon as Cr2053iNonbasicLandSubtype) ?? 0) + qty,
          );
        }
      }
    }

    if (textReferencesSnowPayoff(fullText) && oid) {
      snowPayoffOracles.add(oid);
    }

    for (const st of CR_205_3I_NONBASIC_LAND_SUBTYPES) {
      if (textReferencesLandSubtypePayoff(fullText, st) && oid) {
        const set = payoffOraclesBySubtype.get(st) ?? new Set<string>();
        set.add(oid);
        payoffOraclesBySubtype.set(st, set);
      }
    }
  }

  // Also credit focused synergy groups whose members include a concentration of nonbasic land subtypes
  const focusedMemberOracles = new Set<string>();
  for (const grp of synergyGroups ?? []) {
    const isFocused = grp.specificity
      ? grp.specificity === "focused"
      : (grp.memberCards?.length ?? 0) <= 16;
    if (!isFocused) continue;
    for (const m of grp.memberCards ?? []) focusedMemberOracles.add(m.oracleId);
  }
  const focusedLandSubtypeHits = new Map<Cr2053iNonbasicLandSubtype, number>();
  for (const card of deckFacts) {
    const oid = card.oracleId ?? "";
    if (!oid || !focusedMemberOracles.has(oid)) continue;
    const { isLand, subtypes } = cardSubtypesAndSupertype(card);
    if (!isLand) continue;
    for (const st of subtypes) {
      const canon = canonicalLandSubtype(st);
      if (canon && isNonbasicLandSubtype(canon)) {
        focusedLandSubtypeHits.set(
          canon as Cr2053iNonbasicLandSubtype,
          (focusedLandSubtypeHits.get(canon as Cr2053iNonbasicLandSubtype) ?? 0) +
            (card.quantity ?? 1),
        );
      }
    }
  }

  const activeThemes: ActiveLandSubtypeTheme[] = [];
  const protectedSubtypes = new Set<string>();
  const hasUniversalOverlay = universalOverlayOracleIds.length > 0;

  for (const st of CR_205_3I_NONBASIC_LAND_SUBTYPES) {
    // Mine / Power-Plant / Tower roll up into Urza's when evaluating Tron density,
    // while still protecting their subtype tokens if Urza's is active.
    if (st === "Mine" || st === "Power-Plant" || st === "Tower") continue;

    const landCount = landCountBySubtype.get(st) ?? 0;
    const payoffs = [...(payoffOraclesBySubtype.get(st) ?? [])];
    const focusedHits = focusedLandSubtypeHits.get(st) ?? 0;
    const minDensity = NONBASIC_THEME_MIN_LANDS[st] ?? 5;

    const supportedByUniversalOverlay =
      hasUniversalOverlay && (landCount >= 1 || payoffs.length >= 1);

    const isDedicatedTheme =
      landCount >= minDensity ||
      (landCount >= 3 && payoffs.length >= 2) ||
      (landCount >= 2 && focusedHits >= 2) ||
      (hasCommanderUniversalOverlay && landCount >= 1 && (payoffs.length >= 1 || st === "Locus" || st === "Gate" || st === "Urza's")) ||
      (st === "Urza's" &&
        landCount >= 2 &&
        ((landCountBySubtype.get("Mine") ?? 0) > 0 ||
          (landCountBySubtype.get("Power-Plant") ?? 0) > 0 ||
          (landCountBySubtype.get("Tower") ?? 0) > 0));

    if (isDedicatedTheme) {
      activeThemes.push({
        subtype: st,
        landCount,
        payoffOracleIds: payoffs,
        supportedByUniversalOverlay,
        isDedicatedTheme: true,
      });
      protectedSubtypes.add(st);
      if (st === "Urza's") {
        for (const tron of TRON_SUBTYPES) protectedSubtypes.add(tron);
      }
    }
  }

  const hasSnowTheme = snowLandCount >= 6 && snowPayoffOracles.size >= 1;
  if (hasSnowTheme) {
    activeThemes.push({
      subtype: "Snow",
      landCount: snowLandCount,
      payoffOracleIds: [...snowPayoffOracles],
      supportedByUniversalOverlay: false,
      isDedicatedTheme: true,
    });
    protectedSubtypes.add("Snow");
  }

  activeThemes.sort(
    (a, b) => b.landCount - a.landCount || a.subtype.localeCompare(b.subtype),
  );

  return {
    activeThemes,
    universalOverlayOracleIds,
    protectedSubtypes,
    hasSnowTheme,
    hasAnyDedicatedTheme: activeThemes.length > 0,
  };
}

/** Check whether a land card belongs to any detected active land-subtype theme in the deck. */
export function isProtectedThemeLand(
  card: LandRuleCardLike,
  themes: DeckLandSubtypeThemeDetection,
): boolean {
  if (!themes.hasAnyDedicatedTheme) return false;
  const { isLand, isSnow, subtypes } = cardSubtypesAndSupertype(card);
  if (!isLand) return false;
  if (themes.hasSnowTheme && isSnow) return true;
  for (const st of subtypes) {
    const canon = canonicalLandSubtype(st);
    if (canon && themes.protectedSubtypes.has(canon)) return true;
  }
  return false;
}
