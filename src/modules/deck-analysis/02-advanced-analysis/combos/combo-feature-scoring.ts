import { z } from "zod";
import { createWorkflowContentHash } from "@/lib/workflow/content-hash";
import rawComboFeatureCatalogV1 from "./combo-feature-scores-v1.json";

const outletText = z.string().min(1).max(4000);
const outletStepRefs = z.array(outletText).min(1).max(32);
export const comboOutletSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("game-end"),
    stepKeys: outletStepRefs,
    outcome: z.enum(["you-win", "all-opponents-lose"]),
    description: outletText,
  }),
  z.strictObject({
    kind: z.literal("sustained-restriction"),
    stepKeys: outletStepRefs,
    affected: outletText,
    scope: outletText,
    maintenance: outletText,
  }),
  z.strictObject({
    kind: z.literal("repeatable-resource"),
    stepKeys: outletStepRefs,
    resource: outletText,
    netPerCycle: z.number().int().positive(),
  }),
  z.strictObject({
    kind: z.literal("finite-benefit"),
    stepKeys: outletStepRefs,
    description: outletText,
    limit: outletText,
  }),
]);
export type ComboOutlet = z.infer<typeof comboOutletSchema>;
export const comboOutletValuePolicy = {
  schemaVersion: "ComboOutletValuePolicy@1",
  values: {
    "game-end": 4,
    "sustained-restriction": 3,
    "repeatable-resource": 2,
    "finite-benefit": 1,
  },
} as const;

export const COMBO_FEATURE_SCORE_POLICY_VERSION = "ComboFeatureScorePolicy@1" as const;
export const COMBO_FEATURE_SCORE_CATALOG_VERSION = "ComboFeatureScoreCatalog@1" as const;

export const spellbookBracketTagSchema = z.enum(["R", "S", "P", "O", "C", "E", "B"]);
export type SpellbookBracketTag = z.infer<typeof spellbookBracketTagSchema>;

export const spellbookFeatureStatusSchema = z.enum(["HU", "PU", "H", "C", "S"]);
export type SpellbookFeatureStatus = z.infer<typeof spellbookFeatureStatusSchema>;

export const helperTriggerKindSchema = z.enum([
  "creature-etb",
  "creature-ltb",
  "death-trigger",
  "creature-sac",
  "artifact-etb",
  "artifact-ltb",
  "storm",
  "magecraft",
  "landfall",
  "draw-trigger",
  "discard-trigger",
  "lifegain-trigger",
]);
export type HelperTriggerKind = z.infer<typeof helperTriggerKindSchema>;

export const spellbookFeatureInputSchema = z.strictObject({
  id: z.number().int().positive().nullable().optional(),
  name: z.string().trim().min(1),
  status: spellbookFeatureStatusSchema.nullable().optional(),
  uncountable: z.boolean().optional(),
  quantity: z.number().int().positive().optional(),
});
export type SpellbookFeatureInput = z.infer<typeof spellbookFeatureInputSchema>;

export type PilotComboFeatureEntry = {
  canonicalName: string;
  score: number;
  family: string;
  helperOnly: boolean;
  mandatoryDraw?: boolean;
  outletKind?: ComboOutlet["kind"];
  helperTriggerKinds?: readonly HelperTriggerKind[];
};

export const COMBO_FEATURE_SCORE_POLICY_V1 = {
  schemaVersion: COMBO_FEATURE_SCORE_POLICY_VERSION,
  version: "1.0.0",
  visibility: "internal" as const,
  vmax: 4.0,
  alpha: 0.28,
  rho: 0.5,
  helperDampingWhenNonHelperExists: 0.35,
  unknownStatusFallbackScores: {
    S: 2.6,
    C: 1.8,
    H: 0.2,
    PU: 0.2,
    HU: 0.2,
  } as const,
} as const;

function normalizeFeatureKey(name: string): string {
  return name.trim().replace(/\.+$/, "").replace(/\s+/g, " ").toLowerCase();
}

/**
 * Approved small-scope 64-feature pilot table (61 corpus features + 3 canonical anchors + mandatory Draw the game).
 * Strictly internal — NEVER exposed in player reports, API responses, exports, or Markdown.
 */
export const PILOT_COMBO_FEATURE_TABLE: readonly PilotComboFeatureEntry[] = [
  // Canonical anchors
  {
    canonicalName: "Win the game",
    score: 4.0,
    family: "win",
    helperOnly: false,
    outletKind: "game-end",
  },
  {
    canonicalName: "Infinite damage",
    score: 3.9,
    family: "win-damage",
    helperOnly: false,
    outletKind: "game-end",
  },
  {
    canonicalName: "Infinite lifeloss",
    score: 3.9,
    family: "win-lifeloss",
    helperOnly: false,
    outletKind: "game-end",
  },
  // Tier 4 — Direct wins & game-ending closers
  {
    canonicalName: "Infinite card draw for any number of players",
    score: 3.85,
    family: "win-mill-draw",
    helperOnly: false,
    outletKind: "game-end",
  },
  {
    canonicalName: "Near-infinite mill",
    score: 3.8,
    family: "win-mill",
    helperOnly: false,
    outletKind: "game-end",
  },
  {
    canonicalName: "Infinite creature tokens with haste",
    score: 3.8,
    family: "win-combat",
    helperOnly: false,
    outletKind: "game-end",
  },
  {
    canonicalName: "Exile your library with the ability to play the exiled cards until end of turn",
    score: 3.6,
    family: "deck-access",
    helperOnly: false,
    outletKind: "repeatable-resource",
  },
  {
    canonicalName: "Infinite copies of all permanents",
    score: 3.6,
    family: "board-copies",
    helperOnly: false,
    outletKind: "game-end",
  },
  // Tier 3 — Core infinite resources, locks & asymmetric wipes
  {
    canonicalName: "Infinite card draw",
    score: 3.3,
    family: "card-draw",
    helperOnly: false,
    outletKind: "repeatable-resource",
  },
  {
    canonicalName: "Exile all nonland permanents opponents control",
    score: 3.25,
    family: "opp-wipe",
    helperOnly: false,
    outletKind: "sustained-restriction",
  },
  {
    canonicalName: "Infinite colored mana",
    score: 3.0,
    family: "mana",
    helperOnly: false,
    outletKind: "repeatable-resource",
  },
  {
    canonicalName: "Infinite Treasure tokens",
    score: 3.0,
    family: "mana",
    helperOnly: false,
    outletKind: "repeatable-resource",
  },
  {
    canonicalName: "Infinite mana permanents you control can produce",
    score: 3.0,
    family: "mana",
    helperOnly: false,
    outletKind: "repeatable-resource",
  },
  {
    canonicalName: "Infinite mana lands you control can produce",
    score: 2.95,
    family: "mana",
    helperOnly: false,
    outletKind: "repeatable-resource",
  },
  {
    canonicalName:
      "Infinite mana lands you control that enter the battlefield untapped can produce",
    score: 2.9,
    family: "mana",
    helperOnly: false,
    outletKind: "repeatable-resource",
  },
  {
    canonicalName: "Near-infinite colored mana",
    score: 2.85,
    family: "mana",
    helperOnly: false,
    outletKind: "repeatable-resource",
  },
  {
    canonicalName: "Near-infinite mana lands you control can produce",
    score: 2.75,
    family: "mana",
    helperOnly: false,
    outletKind: "repeatable-resource",
  },
  {
    canonicalName:
      "Near-infinite mana among colors of legendary creatures and planeswalkers you control",
    score: 2.75,
    family: "mana",
    helperOnly: false,
    outletKind: "repeatable-resource",
  },
  {
    canonicalName: "Infinite red mana",
    score: 2.7,
    family: "mana",
    helperOnly: false,
    outletKind: "repeatable-resource",
  },
  {
    canonicalName: "Infinite creature tokens",
    score: 2.65,
    family: "tokens-creature",
    helperOnly: false,
    outletKind: "repeatable-resource",
  },
  {
    canonicalName: "Infinite casts of instants and sorceries in your hand and graveyard",
    score: 2.65,
    family: "spell-recursion",
    helperOnly: false,
    outletKind: "repeatable-resource",
  },
  {
    canonicalName: "Lock",
    score: 2.6,
    family: "lock",
    helperOnly: false,
    outletKind: "sustained-restriction",
  },
  {
    canonicalName: "Infinite copies of instant and sorcery spells on the stack",
    score: 2.55,
    family: "spell-copy",
    helperOnly: false,
    outletKind: "repeatable-resource",
  },
  {
    canonicalName: "Return all cards from your graveyard to your hand",
    score: 2.5,
    family: "gy-recursion",
    helperOnly: false,
    outletKind: "repeatable-resource",
  },
  {
    canonicalName: "Infinite looting",
    score: 2.45,
    family: "card-selection",
    helperOnly: false,
    outletKind: "repeatable-resource",
  },
  {
    canonicalName: "Infinite self-mill",
    score: 2.35,
    family: "self-mill",
    helperOnly: false,
    outletKind: "repeatable-resource",
  },
  // Tier 2 — Contextual / partial / symmetric / bounded payoffs
  {
    canonicalName: "Put all lands from your hand and library onto the battlefield",
    score: 2.2,
    family: "land-ramp",
    helperOnly: false,
    outletKind: "repeatable-resource",
  },
  {
    canonicalName: "Infinite looting for all players",
    score: 2.15,
    family: "card-selection-sym",
    helperOnly: false,
    outletKind: "repeatable-resource",
  },
  {
    canonicalName: "Infinite looting for opponents",
    score: 2.15,
    family: "opp-mill-loot",
    helperOnly: false,
    outletKind: "repeatable-resource",
  },
  {
    canonicalName: "Return any number of artifacts and/or creatures to their owners' hands",
    score: 2.1,
    family: "opp-bounce",
    helperOnly: false,
    outletKind: "sustained-restriction",
  },
  {
    canonicalName: "Prevent all damage that would be dealt to you",
    score: 2.05,
    family: "defense",
    helperOnly: false,
    outletKind: "sustained-restriction",
  },
  {
    canonicalName: "You can't lose the game due to having 0 or less life",
    score: 2.05,
    family: "defense",
    helperOnly: false,
    outletKind: "sustained-restriction",
  },
  {
    canonicalName: "Near-infinite lifeloss for all players",
    score: 1.95,
    family: "sym-lifeloss",
    helperOnly: false,
    outletKind: "finite-benefit",
  },
  {
    canonicalName: "Infinite power for any creature",
    score: 1.85,
    family: "pump",
    helperOnly: false,
    outletKind: "finite-benefit",
  },
  {
    canonicalName: "Near-infinite lifegain",
    score: 1.65,
    family: "lifegain",
    helperOnly: false,
    outletKind: "finite-benefit",
  },
  {
    canonicalName: "Arrange your library in any order",
    score: 1.5,
    family: "library-order",
    helperOnly: false,
    outletKind: "finite-benefit",
  },
  {
    canonicalName: "Near-infinite untap of lands you control",
    score: 1.3,
    family: "mana",
    helperOnly: false,
    outletKind: "repeatable-resource",
  },
  // Tier 1 — Pure helper/trigger enablers (helperOnly = true; requires in-deck payoff discovery in M3)
  {
    canonicalName: "Infinite storm count",
    score: 0.3,
    family: "helper-storm",
    helperOnly: true,
    helperTriggerKinds: ["storm"],
  },
  {
    canonicalName: "Near-infinite storm count",
    score: 0.25,
    family: "helper-storm",
    helperOnly: true,
    helperTriggerKinds: ["storm"],
  },
  {
    canonicalName: "Infinite artifact tokens",
    score: 0.25,
    family: "helper-art-token",
    helperOnly: true,
    helperTriggerKinds: ["artifact-etb"],
  },
  {
    canonicalName: "Infinite creature ETB",
    score: 0.2,
    family: "helper-etb",
    helperOnly: true,
    helperTriggerKinds: ["creature-etb"],
  },
  {
    canonicalName: "Infinite creature LTB",
    score: 0.2,
    family: "helper-ltb",
    helperOnly: true,
    helperTriggerKinds: ["creature-ltb"],
  },
  {
    canonicalName: "Infinite death triggers",
    score: 0.2,
    family: "helper-death",
    helperOnly: true,
    helperTriggerKinds: ["death-trigger"],
  },
  {
    canonicalName: "Infinite creature sacrifice triggers",
    score: 0.2,
    family: "helper-sac",
    helperOnly: true,
    helperTriggerKinds: ["creature-sac", "death-trigger"],
  },
  {
    canonicalName: "Infinite magecraft triggers",
    score: 0.2,
    family: "helper-magecraft",
    helperOnly: true,
    helperTriggerKinds: ["magecraft"],
  },
  {
    canonicalName: "Infinite landfall triggers",
    score: 0.2,
    family: "helper-landfall",
    helperOnly: true,
    helperTriggerKinds: ["landfall"],
  },
  {
    canonicalName: "Infinite draw triggers",
    score: 0.2,
    family: "helper-draw-trig",
    helperOnly: true,
    helperTriggerKinds: ["draw-trigger"],
  },
  {
    canonicalName: "Infinite blinking",
    score: 0.2,
    family: "helper-blink",
    helperOnly: true,
    helperTriggerKinds: ["creature-etb", "creature-ltb"],
  },
  {
    canonicalName: "Infinite blinking of permanents",
    score: 0.2,
    family: "helper-blink",
    helperOnly: true,
    helperTriggerKinds: ["creature-etb", "creature-ltb"],
  },
  {
    canonicalName: "Near-infinite creature ETB",
    score: 0.15,
    family: "helper-etb",
    helperOnly: true,
    helperTriggerKinds: ["creature-etb"],
  },
  {
    canonicalName: "Near-infinite creature LTB",
    score: 0.15,
    family: "helper-ltb",
    helperOnly: true,
    helperTriggerKinds: ["creature-ltb"],
  },
  {
    canonicalName: "Near-infinite death triggers",
    score: 0.15,
    family: "helper-death",
    helperOnly: true,
    helperTriggerKinds: ["death-trigger"],
  },
  {
    canonicalName: "Near-infinite creature sacrifice triggers",
    score: 0.15,
    family: "helper-sac",
    helperOnly: true,
    helperTriggerKinds: ["creature-sac", "death-trigger"],
  },
  {
    canonicalName: "Near-infinite magecraft triggers",
    score: 0.15,
    family: "helper-magecraft",
    helperOnly: true,
    helperTriggerKinds: ["magecraft"],
  },
  {
    canonicalName: "Near-infinite landfall triggers",
    score: 0.15,
    family: "helper-landfall",
    helperOnly: true,
    helperTriggerKinds: ["landfall"],
  },
  {
    canonicalName: "Near-infinite lifegain triggers",
    score: 0.15,
    family: "helper-lifegain-trig",
    helperOnly: true,
    helperTriggerKinds: ["lifegain-trigger"],
  },
  {
    canonicalName: "Infinite artifact ETB",
    score: 0.15,
    family: "helper-art-etb",
    helperOnly: true,
    helperTriggerKinds: ["artifact-etb"],
  },
  {
    canonicalName: "Infinite artifact LTB",
    score: 0.15,
    family: "helper-art-ltb",
    helperOnly: true,
    helperTriggerKinds: ["artifact-ltb"],
  },
  {
    canonicalName: "Infinite artifact sacrifice triggers",
    score: 0.15,
    family: "helper-art-sac",
    helperOnly: true,
    helperTriggerKinds: ["artifact-ltb"],
  },
  {
    canonicalName: "Infinite blinking of artifacts",
    score: 0.15,
    family: "helper-art-blink",
    helperOnly: true,
    helperTriggerKinds: ["artifact-etb", "artifact-ltb"],
  },
  {
    canonicalName: "Infinite blinking of lands",
    score: 0.15,
    family: "helper-land-blink",
    helperOnly: true,
    helperTriggerKinds: ["landfall"],
  },
  {
    canonicalName: "Infinite self-discard triggers",
    score: 0.15,
    family: "helper-discard-trig",
    helperOnly: true,
    helperTriggerKinds: ["discard-trigger"],
  },
  {
    canonicalName: "Infinite draw triggers for all players",
    score: 0.15,
    family: "helper-draw-trig",
    helperOnly: true,
    helperTriggerKinds: ["draw-trigger"],
  },
  {
    canonicalName: "Infinite draw triggers for any number of players",
    score: 0.15,
    family: "helper-draw-trig",
    helperOnly: true,
    helperTriggerKinds: ["draw-trigger"],
  },
  // Special mandatory-draw rule
  {
    canonicalName: "Draw the game",
    score: 0.0,
    family: "mandatory-draw",
    helperOnly: true,
    mandatoryDraw: true,
  },
] as const;

const PILOT_FEATURE_BY_KEY = new Map<string, PilotComboFeatureEntry>(
  PILOT_COMBO_FEATURE_TABLE.map((entry) => [normalizeFeatureKey(entry.canonicalName), entry]),
);

export type ComboFeatureCatalogEntry = {
  id: number;
  canonicalName: string;
  status: SpellbookFeatureStatus;
  uncountable: boolean;
  score: number;
  family: string;
  helperOnly: boolean;
  sourceTier: "pilot-locked" | "full-catalog-scored" | "spellbook-utility";
  mandatoryDraw?: boolean;
  utilityTag?: boolean;
  outletKind?: ComboOutlet["kind"];
  helperTriggerKinds?: readonly HelperTriggerKind[];
};

export type ComboFeatureScoreCatalogV1 = {
  schemaVersion: typeof COMBO_FEATURE_SCORE_CATALOG_VERSION;
  policyVersion: typeof COMBO_FEATURE_SCORE_POLICY_VERSION;
  catalogVersion: string;
  visibility: "internal";
  capturedAt: string;
  sourceEndpoint: string;
  sourceFeaturesSha256: string;
  totalFeatures: number;
  pilotLockedCount: number;
  scoredOutcomeCount: number;
  utilityTagCount: number;
  entries: readonly ComboFeatureCatalogEntry[];
  contentHash: string;
};

export const FULL_COMBO_FEATURE_CATALOG_V1 =
  rawComboFeatureCatalogV1 as unknown as ComboFeatureScoreCatalogV1;

const CATALOG_FEATURE_BY_KEY = new Map<string, ComboFeatureCatalogEntry>(
  FULL_COMBO_FEATURE_CATALOG_V1.entries.map((entry) => [
    normalizeFeatureKey(entry.canonicalName),
    entry,
  ]),
);

const CATALOG_FEATURE_BY_ID = new Map<number, ComboFeatureCatalogEntry>(
  FULL_COMBO_FEATURE_CATALOG_V1.entries.map((entry) => [entry.id, entry]),
);

export function validateComboFeatureScoreCatalogIntegrity(): {
  totalFeatures: number;
  pilotLockedCount: number;
  scoredOutcomeCount: number;
  utilityTagCount: number;
  contentHash: string;
} {
  const { contentHash, ...body } = FULL_COMBO_FEATURE_CATALOG_V1;
  const computedHash = createWorkflowContentHash(body);
  if (computedHash !== contentHash) {
    throw new Error(
      `ComboFeatureScoreCatalog@1 integrity check failed: expected contentHash=${contentHash}, computed=${computedHash}.`,
    );
  }
  if (
    FULL_COMBO_FEATURE_CATALOG_V1.entries.length !== FULL_COMBO_FEATURE_CATALOG_V1.totalFeatures
  ) {
    throw new Error(
      `ComboFeatureScoreCatalog@1 count mismatch: entries=${FULL_COMBO_FEATURE_CATALOG_V1.entries.length}, totalFeatures=${FULL_COMBO_FEATURE_CATALOG_V1.totalFeatures}.`,
    );
  }
  if (CATALOG_FEATURE_BY_ID.size !== FULL_COMBO_FEATURE_CATALOG_V1.totalFeatures) {
    throw new Error("ComboFeatureScoreCatalog@1 contains duplicate feature IDs.");
  }
  if (CATALOG_FEATURE_BY_KEY.size !== FULL_COMBO_FEATURE_CATALOG_V1.totalFeatures) {
    throw new Error("ComboFeatureScoreCatalog@1 contains duplicate normalized canonicalNames.");
  }
  for (const pilot of PILOT_COMBO_FEATURE_TABLE) {
    const match = CATALOG_FEATURE_BY_KEY.get(normalizeFeatureKey(pilot.canonicalName));
    if (!match) {
      throw new Error(`Locked pilot feature missing from full catalog: "${pilot.canonicalName}".`);
    }
    if (
      match.score !== pilot.score ||
      match.family !== pilot.family ||
      match.helperOnly !== pilot.helperOnly
    ) {
      throw new Error(`Locked pilot feature drifted in full catalog: "${pilot.canonicalName}".`);
    }
  }
  return {
    totalFeatures: FULL_COMBO_FEATURE_CATALOG_V1.totalFeatures,
    pilotLockedCount: FULL_COMBO_FEATURE_CATALOG_V1.pilotLockedCount,
    scoredOutcomeCount: FULL_COMBO_FEATURE_CATALOG_V1.scoredOutcomeCount,
    utilityTagCount: FULL_COMBO_FEATURE_CATALOG_V1.utilityTagCount,
    contentHash,
  };
}

function inferTriggerKindsFromName(name: string): HelperTriggerKind[] {
  const lower = name.toLowerCase();
  const kinds: HelperTriggerKind[] = [];
  if (
    /\bcreature\s+etb\b|\bblinking(?:\s+of\s+permanents|\s+of\s+creatures)?\b|\benters-the-battlefield\s+triggers?\b/.test(
      lower,
    )
  ) {
    kinds.push("creature-etb");
  }
  if (
    /\bcreature\s+ltb\b|\bblinking(?:\s+of\s+permanents|\s+of\s+creatures)?\b|\bleaves-the-battlefield\s+triggers?\b/.test(
      lower,
    )
  ) {
    kinds.push("creature-ltb");
  }
  if (/\bdeath\s+triggers?\b|\bdies\s+triggers?\b/.test(lower)) kinds.push("death-trigger");
  if (/\bcreature\s+sacrifice\s+triggers?\b/.test(lower)) kinds.push("creature-sac");
  if (/\bartifact\s+(?:etb|tokens)\b|\bblinking\s+of\s+artifacts\b/.test(lower))
    kinds.push("artifact-etb");
  if (/\bartifact\s+(?:ltb|sacrifice\s+triggers?)\b|\bblinking\s+of\s+artifacts\b/.test(lower))
    kinds.push("artifact-ltb");
  if (/\bstorm\s+count\b/.test(lower)) kinds.push("storm");
  if (/\bmagecraft\s+triggers?\b/.test(lower)) kinds.push("magecraft");
  if (/\blandfall\s+triggers?\b|\bblinking\s+of\s+lands\b/.test(lower)) kinds.push("landfall");
  if (/\bdraw\s+triggers?\b/.test(lower)) kinds.push("draw-trigger");
  if (/\bdiscard\s+triggers?\b/.test(lower)) kinds.push("discard-trigger");
  if (/\blifegain\s+triggers?\b/.test(lower)) kinds.push("lifegain-trigger");
  return [...new Set(kinds)];
}

function resolveUnknownFeatureFallback(input: SpellbookFeatureInput): {
  score: number;
  family: string;
  helperOnly: boolean;
  mandatoryDraw: boolean;
  outletKind: ComboOutlet["kind"] | undefined;
  helperTriggerKinds: HelperTriggerKind[];
} {
  const key = normalizeFeatureKey(input.name);
  const slug =
    key
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 32) || "unknown";

  if (/\bdraw\s+the\s+game\b/.test(key)) {
    return {
      score: 0.0,
      family: "mandatory-draw",
      helperOnly: true,
      mandatoryDraw: true,
      outletKind: undefined,
      helperTriggerKinds: [],
    };
  }

  const triggerKinds = inferTriggerKindsFromName(key);
  if (input.status === "H" || input.status === "PU" || input.status === "HU") {
    return {
      score: COMBO_FEATURE_SCORE_POLICY_V1.unknownStatusFallbackScores[input.status],
      family: `unknown-helper:${slug}`,
      helperOnly: true,
      mandatoryDraw: false,
      outletKind: undefined,
      helperTriggerKinds: triggerKinds,
    };
  }

  if (/\bwin\s+the\s+game\b|\bopponents?\s+lose\s+the\s+game\b/.test(key)) {
    return {
      score: 4.0,
      family: "win",
      helperOnly: false,
      mandatoryDraw: false,
      outletKind: "game-end",
      helperTriggerKinds: [],
    };
  }
  if (
    /\b(?:infinite|near-infinite)\s+(?:damage|life\s*loss|mill|turns)\b(?!\s+self|\s+for\s+all)/.test(
      key,
    )
  ) {
    return {
      score: 3.85,
      family: `unknown-win:${slug}`,
      helperOnly: false,
      mandatoryDraw: false,
      outletKind: "game-end",
      helperTriggerKinds: [],
    };
  }
  if (
    /\b(?:infinite|near-infinite)\s+(?:colored|colorless|white|blue|black|red|green)?\s*mana\b/.test(
      key,
    )
  ) {
    return {
      score: 2.7,
      family: "mana",
      helperOnly: false,
      mandatoryDraw: false,
      outletKind: "repeatable-resource",
      helperTriggerKinds: [],
    };
  }
  if (/\b(?:infinite|near-infinite)\s+(?:card\s+draw|looting)\b/.test(key)) {
    return {
      score: 2.8,
      family: "card-draw",
      helperOnly: false,
      mandatoryDraw: false,
      outletKind: "repeatable-resource",
      helperTriggerKinds: [],
    };
  }
  if (/\btriggers?\b|\b(?:etb|ltb|blinking|storm\s+count)\b/.test(key)) {
    return {
      score: 0.2,
      family: `unknown-helper:${slug}`,
      helperOnly: true,
      mandatoryDraw: false,
      outletKind: undefined,
      helperTriggerKinds: triggerKinds,
    };
  }

  if (input.status === "S") {
    return {
      score: COMBO_FEATURE_SCORE_POLICY_V1.unknownStatusFallbackScores.S,
      family: `unknown-standalone:${slug}`,
      helperOnly: false,
      mandatoryDraw: false,
      outletKind: "repeatable-resource",
      helperTriggerKinds: [],
    };
  }
  if (input.status === "C") {
    return {
      score: COMBO_FEATURE_SCORE_POLICY_V1.unknownStatusFallbackScores.C,
      family: `unknown-contextual:${slug}`,
      helperOnly: false,
      mandatoryDraw: false,
      outletKind: "finite-benefit",
      helperTriggerKinds: [],
    };
  }

  return {
    score: 1.5,
    family: `unknown-contextual:${slug}`,
    helperOnly: false,
    mandatoryDraw: false,
    outletKind: "finite-benefit",
    helperTriggerKinds: [],
  };
}

export const comboFeatureScoreBreakdownSchema = z.strictObject({
  visibility: z.literal("internal"),
  policyVersion: z.literal(COMBO_FEATURE_SCORE_POLICY_VERSION),
  baseScore: z.number().finite().min(0).max(4),
  helperOnly: z.boolean(),
  mandatoryDraw: z.boolean(),
  helperTriggerKinds: z.array(helperTriggerKindSchema),
  dedupedFamilyCount: z.number().int().nonnegative(),
  matchedFeatures: z.array(
    z.strictObject({
      name: z.string().min(1),
      family: z.string().min(1),
      score: z.number().finite().min(0).max(4),
      helperOnly: z.boolean(),
      source: z.enum(["pilot-table", "full-catalog", "status-fallback"]),
    }),
  ),
  unscoredFeatures: z.array(z.string().min(1)),
});
export type ComboFeatureScoreBreakdown = z.infer<typeof comboFeatureScoreBreakdownSchema>;

export type ComboFeatureScoreResult = {
  score: number;
  helperOnly: boolean;
  mandatoryDraw: boolean;
  helperTriggerKinds: HelperTriggerKind[];
  outletKinds: ComboOutlet["kind"][];
  unscoredFeatures: string[];
  breakdown: ComboFeatureScoreBreakdown;
};

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/**
 * Deterministic Headroom Noisy-OR combo feature scorer (`ComboFeatureScorePolicy@1`).
 *
 * Steps:
 * 1. If any produced feature is `Draw the game`, returns `score = 0.0`, `mandatoryDraw = true`, `helperOnly = true`.
 * 2. Maps each feature via the frozen 1,352-feature Spellbook catalog (`ComboFeatureScoreCatalog@1`,
 *    preserving all 65 approved pilot anchors verbatim; exact normalized name match first, then official ID
 *    fallback for reworded existing IDs; conservative status fallback ONLY for brand-new post-snapshot features).
 * 3. Deduplicates same-family features by keeping the maximum score per family.
 * 4. Sorts deduplicated families descending (`v_1 >= ... >= v_m`) and applies Headroom Noisy-OR:
 *    `p_k = v_k / 4.0`, `rem = 1 - p_1`,
 *    for `k >= 2`: `effAlpha = (hasNonHelper && item.helperOnly) ? alpha * 0.35 : alpha`,
 *    `rem *= (1 - effAlpha * rho^(k-2) * p_k)`,
 *    `score = 4.0 * (1 - rem)`.
 */
export function scoreComboFeaturesV1(
  produces: ReadonlyArray<SpellbookFeatureInput | string>,
): ComboFeatureScoreResult {
  const normalizedInputs: SpellbookFeatureInput[] = produces
    .map((entry) => (typeof entry === "string" ? { name: entry } : entry))
    .filter((entry) => entry.name.trim().length > 0);

  if (normalizedInputs.length === 0) {
    return {
      score: 0,
      helperOnly: true,
      mandatoryDraw: false,
      helperTriggerKinds: [],
      outletKinds: [],
      unscoredFeatures: [],
      breakdown: {
        visibility: "internal",
        policyVersion: COMBO_FEATURE_SCORE_POLICY_VERSION,
        baseScore: 0,
        helperOnly: true,
        mandatoryDraw: false,
        helperTriggerKinds: [],
        dedupedFamilyCount: 0,
        matchedFeatures: [],
        unscoredFeatures: [],
      },
    };
  }

  const resolvedItems: Array<{
    name: string;
    score: number;
    family: string;
    helperOnly: boolean;
    mandatoryDraw: boolean;
    outletKind?: ComboOutlet["kind"];
    helperTriggerKinds: readonly HelperTriggerKind[];
    source: "pilot-table" | "full-catalog" | "status-fallback";
  }> = [];

  const unscoredFeatures: string[] = [];

  for (const input of normalizedInputs) {
    const key = normalizeFeatureKey(input.name);
    const catalogMatch =
      CATALOG_FEATURE_BY_KEY.get(key) ??
      (typeof input.id === "number" ? CATALOG_FEATURE_BY_ID.get(input.id) : undefined);

    if (catalogMatch) {
      resolvedItems.push({
        name: input.name.trim(),
        score: catalogMatch.score,
        family: catalogMatch.family,
        helperOnly: catalogMatch.helperOnly,
        mandatoryDraw: Boolean(catalogMatch.mandatoryDraw),
        outletKind: catalogMatch.outletKind,
        helperTriggerKinds: catalogMatch.helperTriggerKinds ?? [],
        source: catalogMatch.sourceTier === "pilot-locked" ? "pilot-table" : "full-catalog",
      });
    } else {
      const pilot = PILOT_FEATURE_BY_KEY.get(key);
      if (pilot) {
        resolvedItems.push({
          name: input.name.trim(),
          score: pilot.score,
          family: pilot.family,
          helperOnly: pilot.helperOnly,
          mandatoryDraw: Boolean(pilot.mandatoryDraw),
          outletKind: pilot.outletKind,
          helperTriggerKinds: pilot.helperTriggerKinds ?? [],
          source: "pilot-table",
        });
      } else {
        const fb = resolveUnknownFeatureFallback(input);
        if (!fb.mandatoryDraw) unscoredFeatures.push(input.name.trim());
        resolvedItems.push({
          name: input.name.trim(),
          score: fb.score,
          family: fb.family,
          helperOnly: fb.helperOnly,
          mandatoryDraw: fb.mandatoryDraw,
          outletKind: fb.outletKind,
          helperTriggerKinds: fb.helperTriggerKinds,
          source: "status-fallback",
        });
      }
    }
  }

  const allTriggerKinds = [
    ...new Set(resolvedItems.flatMap((i) => i.helperTriggerKinds)),
  ].sort() as HelperTriggerKind[];
  const uniqueUnscored = [...new Set(unscoredFeatures)].sort();

  // Rule 1: Mandatory draw loop overrides score to 0.00.
  if (resolvedItems.some((item) => item.mandatoryDraw)) {
    return {
      score: 0,
      helperOnly: true,
      mandatoryDraw: true,
      helperTriggerKinds: allTriggerKinds,
      outletKinds: [],
      unscoredFeatures: uniqueUnscored,
      breakdown: {
        visibility: "internal",
        policyVersion: COMBO_FEATURE_SCORE_POLICY_VERSION,
        baseScore: 0,
        helperOnly: true,
        mandatoryDraw: true,
        helperTriggerKinds: allTriggerKinds,
        dedupedFamilyCount: 1,
        matchedFeatures: resolvedItems.map(({ name, family, score, helperOnly, source }) => ({
          name,
          family,
          score,
          helperOnly,
          source,
        })),
        unscoredFeatures: uniqueUnscored,
      },
    };
  }

  // Rule 2: Same-family max deduplication.
  const byFamily = new Map<string, (typeof resolvedItems)[number]>();
  for (const item of resolvedItems) {
    const prev = byFamily.get(item.family);
    if (
      !prev ||
      item.score > prev.score ||
      (item.score === prev.score && prev.helperOnly && !item.helperOnly)
    ) {
      byFamily.set(item.family, item);
    }
  }

  const deduped = [...byFamily.values()].sort(
    (a, b) =>
      b.score - a.score ||
      Number(a.helperOnly) - Number(b.helperOnly) ||
      a.family.localeCompare(b.family),
  );

  const hasNonHelper = deduped.some((d) => !d.helperOnly);
  const { vmax, alpha, rho, helperDampingWhenNonHelperExists } = COMBO_FEATURE_SCORE_POLICY_V1;

  // Rule 3: Headroom Noisy-OR aggregation.
  let remaining = 1 - deduped[0].score / vmax;
  for (let i = 1; i < deduped.length; i += 1) {
    const item = deduped[i];
    const p = item.score / vmax;
    const effAlpha =
      hasNonHelper && item.helperOnly ? alpha * helperDampingWhenNonHelperExists : alpha;
    const w = effAlpha * Math.pow(rho, i - 1);
    remaining *= 1 - w * p;
  }
  const finalScore = Math.max(0, Math.min(vmax, round3(vmax * (1 - remaining))));

  // Map outletKinds deterministically for downstream compatibility.
  const outletSet = new Set<ComboOutlet["kind"]>();
  for (const item of deduped) {
    if (item.outletKind) {
      outletSet.add(item.outletKind);
    }
  }
  if (outletSet.size === 0) {
    outletSet.add("finite-benefit");
  }
  const outletKinds = [...outletSet].sort() as ComboOutlet["kind"][];

  return {
    score: finalScore,
    helperOnly: !hasNonHelper,
    mandatoryDraw: false,
    helperTriggerKinds: allTriggerKinds,
    outletKinds,
    unscoredFeatures: uniqueUnscored,
    breakdown: {
      visibility: "internal",
      policyVersion: COMBO_FEATURE_SCORE_POLICY_VERSION,
      baseScore: finalScore,
      helperOnly: !hasNonHelper,
      mandatoryDraw: false,
      helperTriggerKinds: allTriggerKinds,
      dedupedFamilyCount: deduped.length,
      matchedFeatures: deduped.map(({ name, family, score, helperOnly, source }) => ({
        name,
        family,
        score,
        helperOnly,
        source,
      })),
      unscoredFeatures: uniqueUnscored,
    },
  };
}
