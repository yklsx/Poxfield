import { z } from "zod";
import type { CardFactProfile } from "@/lib/workflow/contracts";
import { classifyFastManaLand, isTrueFastManaProducer } from "../mana-v2";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";

/**
 * 8 Major Functional Categories grouping 56 CommanderSalt-aligned fine-grained roles (`BasicRolePolicy@3`).
 * - Categories 1–5 align 1:1 with the legacy 5 core functional roles (`mana-acceleration`, `draw-selection`,
 *   `tutor`, `recursion`, `interaction`) for seamless downstream continuity.
 * - Categories 6–8 (`win-condition`, `engine-synergy`, `utility-tempo`) capture finishers, archetype engines,
 *   and tempo/table mechanics previously invisible in Module 1.
 */
export const MAJOR_ROLE_CATEGORIES = [
  "mana-acceleration",
  "draw-selection",
  "tutor",
  "recursion",
  "interaction",
  "win-condition",
  "engine-synergy",
  "utility-tempo",
] as const;

export const majorRoleCategorySchema = z.enum(MAJOR_ROLE_CATEGORIES);
export type MajorRoleCategory = z.infer<typeof majorRoleCategorySchema>;

export const FINE_ROLES_BY_MAJOR = {
  "mana-acceleration": [
    "fast-mana",
    "ramp",
    "cost-reduction",
    "mana-fixing",
    "mana-doubler",
    "ritual-burst",
  ],
  "draw-selection": [
    "card-draw",
    "impulse-draw",
    "topdeck-play",
    "cantrip",
    "wheel",
    "card-selection",
  ],
  tutor: ["nonland-tutor", "utility-land-tutor", "entomb-tutor"],
  recursion: ["reanimator", "graveyard-recursion", "spell-recursion"],
  interaction: [
    "spot-removal",
    "board-wipe",
    "counterspell",
    "edict",
    "graveyard-hate",
    "stax",
    "taxes",
    "mld",
    "protection-evasion",
    "stack-redirect",
    "theft",
    "hand-disruption",
    "goad-control",
    "pillowfort",
  ],
  "win-condition": [
    "alt-wincon",
    "burn-drain",
    "group-slug",
    "mill",
    "poison",
    "anthem",
    "overrun",
    "voltron",
    "extra-combats",
  ],
  "engine-synergy": [
    "tokens",
    "multipliers",
    "spell-copy",
    "plus-one-counters",
    "aristocrats",
    "enchantress",
    "lands-matter",
    "kindred",
    "superfriends",
    "blink",
    "animate",
  ],
  "utility-tempo": ["cheat-into-play", "extra-turns", "politics-grouphug", "clone"],
} as const satisfies Record<MajorRoleCategory, readonly string[]>;

export const ALL_FINE_ROLES = [
  ...FINE_ROLES_BY_MAJOR["mana-acceleration"],
  ...FINE_ROLES_BY_MAJOR["draw-selection"],
  ...FINE_ROLES_BY_MAJOR.tutor,
  ...FINE_ROLES_BY_MAJOR.recursion,
  ...FINE_ROLES_BY_MAJOR.interaction,
  ...FINE_ROLES_BY_MAJOR["win-condition"],
  ...FINE_ROLES_BY_MAJOR["engine-synergy"],
  ...FINE_ROLES_BY_MAJOR["utility-tempo"],
] as const;

export const fineRoleSchema = z.enum(ALL_FINE_ROLES);
export type FineRole = z.infer<typeof fineRoleSchema>;

export const FINE_ROLE_TO_MAJOR: Readonly<Record<FineRole, MajorRoleCategory>> = Object.freeze(
  Object.fromEntries(
    (
      Object.entries(FINE_ROLES_BY_MAJOR) as Array<[MajorRoleCategory, readonly FineRole[]]>
    ).flatMap(([major, fines]) => fines.map((fine) => [fine, major])),
  ) as Record<FineRole, MajorRoleCategory>,
);

export const roleEfficiencyHintSchema = z.enum(["active", "passive-engine", "conditional"]);
export type RoleEfficiencyHint = z.infer<typeof roleEfficiencyHintSchema>;

export const roleAgencySchema = z.enum(["self-contained", "opponent-driven", "setup-dependent"]);
export type RoleAgency = z.infer<typeof roleAgencySchema>;

export const roleTimingSchema = z.enum(["instant-speed", "sorcery-speed", "static-or-triggered"]);
export type RoleTiming = z.infer<typeof roleTimingSchema>;

export const drawQualitySchema = z.enum([
  "selection-plus-draw",
  "blind-draw",
  "pure-topdeck-selection",
  "impulse-or-topdeck-play",
]);
export type DrawQuality = z.infer<typeof drawQualitySchema>;

export const roleStructuralTraitsSchema = z.strictObject({
  agency: roleAgencySchema,
  timing: roleTimingSchema,
  drawQuality: drawQualitySchema.optional(),
  lookDepth: z.number().int().nonnegative().optional(),
  cardsToHand: z.number().int().nonnegative().optional(),
});
export type RoleStructuralTraits = z.infer<typeof roleStructuralTraitsSchema>;

export const cardAttributeTagSchema = z.enum(["pregame", "any-number-of", "free-alt-cost"]);
export type CardAttributeTag = z.infer<typeof cardAttributeTagSchema>;

export const basicFineRoleEntryV3Schema = z.strictObject({
  entryId: z.string().regex(/^[a-f0-9]{64}$/),
  oracleId: z.string().min(1),
  zone: z.enum(["main", "command"]),
  quantity: z.number().int().positive(),
  majorCategory: majorRoleCategorySchema,
  fineRole: fineRoleSchema,
  repeatable: z.boolean(),
  efficiencyHint: roleEfficiencyHintSchema,
  structuralTraits: roleStructuralTraitsSchema.optional(),
  evidenceSource: z.enum(["capability-role", "producer-feature", "cost-reduction", "rule-pattern"]),
});
export type BasicFineRoleEntryV3 = z.infer<typeof basicFineRoleEntryV3Schema>;

export const fineRoleTotalSchema = z.strictObject({
  majorCategory: majorRoleCategorySchema,
  fineRole: fineRoleSchema,
  entities: z.number().int().nonnegative(),
  oracles: z.number().int().nonnegative(),
  repeatableEntities: z.number().int().nonnegative(),
});
export type FineRoleTotal = z.infer<typeof fineRoleTotalSchema>;

export const majorCategoryTotalSchema = z.strictObject({
  majorCategory: majorRoleCategorySchema,
  entities: z.number().int().nonnegative(),
  oracles: z.number().int().nonnegative(),
});
export type MajorCategoryTotal = z.infer<typeof majorCategoryTotalSchema>;

export const cardAttributeEntrySchema = z.strictObject({
  oracleId: z.string().min(1),
  attributes: z.array(cardAttributeTagSchema),
});
export type CardAttributeEntry = z.infer<typeof cardAttributeEntrySchema>;

/** Legacy 5-role entry shape consumed by extractFineRolesV3. */
export type LegacyRoleSignal = {
  roleId?: string;
  locator?: string;
  definitionId?: string;
  oracleId: string;
  zone: "main" | "command";
  quantity: number;
  role: "draw-selection" | "tutor" | "recursion" | "mana-acceleration" | "interaction";
  subRole: string | null;
  operation: string;
  subject: "controller" | "opponent" | "any" | "unresolved";
  pattern: "per-cast" | "per-trigger" | "activation" | "consumes-source" | "continuous";
  repeatable: boolean;
  status: "confirmed" | "conditional" | "unresolved";
};

export type ProducerSignal = {
  oracleId: string;
  zone: "main" | "command";
  quantity: number;
  manaValue: number;
  isCreature: boolean;
  hasHaste: boolean;
  consumesSource: boolean;
  producedColors: readonly string[];
  netManaAmount: number;
};

export type CostReductionSignal = {
  oracleId: string;
  quantity: number;
  manaValue: number;
  genericAmount: number;
  matchingOracleIds: readonly string[];
  statement: string;
};

function stripReminder(text: string): string {
  let out = text;
  let prev = "";
  while (out !== prev) {
    prev = out;
    out = out.replace(/\([^()]*\)/g, " ");
  }
  return out.replace(/\s+/g, " ").trim();
}

function fullCardText(fact: CardFactProfile): string {
  return fact.faces.map((f) => stripReminder(f.oracleText ?? "")).join("\n");
}

function isFrontLand(fact: CardFactProfile): boolean {
  return Boolean(fact.faces[0]?.cardTypes.includes("Land"));
}

function hasCardType(fact: CardFactProfile, typeName: string): boolean {
  return fact.faces.some((f) => f.cardTypes.includes(typeName));
}

function hasSubtype(fact: CardFactProfile, subtypeName: string): boolean {
  return fact.faces.some((f) => f.subtypes.includes(subtypeName));
}

function isFreeAltCostFact(fact: CardFactProfile): boolean {
  const frontCost = (fact.faces[0]?.manaCost ?? "").trim();
  if (frontCost === "{0}" || /^(?:\{[WUBRGC]\/P\})+$/i.test(frontCost)) return true;
  const txt = fullCardText(fact);
  return (
    /\byou\s+may\s+cast\s+this\s+spell\s+without\s+paying\s+its\s+mana\s+cost\b/i.test(txt) ||
    /\byou\s+may\s+(?:pay\s+(?:0|\{0\}|\d+\s+life)|exile\s+(?:a|an|one|two)\s+[a-z]+\s+cards?\s+from\s+your\s+hand|discard\s+[^.\n]+|sacrifice\s+[^.\n]+)\b[^.\n]*\brather\s+than\s+pay(?:ing)?\s+this\s+spell['’]s\s+mana\s+cost\b/i.test(
      txt,
    ) ||
    /\bevoke\s*[—–-]\s*(?:exile|discard|sacrifice|pay\s+\d+\s+life|\{0\})\b/i.test(txt)
  );
}

/**
 * Determine whether a triggered non-instant/non-sorcery damage ability is a passive damage engine
 * (e.g., Warstorm Surge, All Will Be One) rather than active single-target removal.
 * Per owner ruling: still tagged `spot-removal` with `efficiencyHint: "passive-engine"` AND `burn-drain`,
 * so downstream efficiency & adequacy diagnostics weight it much lower than active cheap spot removal.
 */
function isPassiveDamageEngineCard(fact: CardFactProfile, text: string): boolean {
  const isPermanent = fact.faces.some((f) =>
    f.cardTypes.some(
      (t) => t === "Enchantment" || t === "Artifact" || t === "Creature" || t === "Planeswalker",
    ),
  );
  if (!isPermanent) return false;
  const hasTriggeredAnyOrCreatureDamage =
    /\bwhenever\b[^.\n]*\bdeals?\s+(?:[^.\n]*?\bdamage\b|\bdamage\s+equal\s+to\b[^.\n]*?)\s+to\s+(?:any\s+target|target\s+(?:creature|opponent|planeswalker|battle))/i.test(
      text,
    );
  const hasDirectEtbOrActivatedKill =
    /\bwhen\s+(?:this\s+[a-z]+|~)\s+enters[^.\n]*\b(?:destroy|exile|deals?\s+\d+\s+damage)\s+target\b/i.test(
      text,
    ) || /\{[^}]+\}[^:\n]*:\s*[^.\n]*\b(?:destroy|exile)\s+target\b/i.test(text);
  return hasTriggeredAnyOrCreatureDamage && !hasDirectEtbOrActivatedKill;
}

const SMALL_COUNT_WORDS: Readonly<Record<string, number>> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};

function parseSmallCount(raw: string | undefined): number | null {
  if (!raw) return null;
  const low = raw.trim().toLowerCase();
  if (low in SMALL_COUNT_WORDS) return SMALL_COUNT_WORDS[low];
  const n = Number(low);
  return Number.isInteger(n) && n >= 0 && n <= 20 ? n : null;
}

/**
 * Information-gain multiplier for selection+draw effects seeing `lookDepth` cards and putting
 * `cardsToHand` into hand (strictly > 1.0 whenever lookDepth > cardsToHand >= 1, e.g.,
 * Ponder (3,1) = 1.275, Opt (2,1) = 1.173, Impulse (4,1) = 1.347, Dig Through Time (7,2) = 1.313,
 * blind draw (1,1) = 1.000). Derived from extra-card information gain rather than magic constants.
 */
export function computeSelectionQualityMultiplier(lookDepth: number, cardsToHand: number): number {
  if (!(cardsToHand > 0) || !(lookDepth > cardsToHand)) return 1.0;
  const extraRatio = (lookDepth - cardsToHand) / cardsToHand;
  return Math.round((1 + 0.25 * Math.log(1 + extraRatio)) * 1000) / 1000;
}

function deriveRoleStructuralTraits(params: {
  fact: CardFactProfile;
  text: string;
  fineRole: FineRole;
  majorCategory: MajorRoleCategory;
  efficiencyHint: RoleEfficiencyHint;
}): RoleStructuralTraits {
  const { fact, text, fineRole, majorCategory, efficiencyHint } = params;

  const isInstantOrFlash = fact.faces.some(
    (f) => f.cardTypes.includes("Instant") || /\bflash\b/i.test(f.oracleText ?? ""),
  );
  const hasInstantActivatedAbility =
    /\{[^}]+\}[^:\n]*:/.test(text) && !/\bactivate\s+only\s+as\s+a\s+sorcery\b/i.test(text);
  const isPermanent = fact.faces.some((f) =>
    f.cardTypes.some(
      (t) =>
        t === "Enchantment" ||
        t === "Artifact" ||
        t === "Creature" ||
        t === "Planeswalker" ||
        t === "Land",
    ),
  );
  const hasTriggerOrStatic = /\b(?:whenever|at\s+the\s+beginning\s+of|if\s+[^.\n]+would)\b/i.test(
    text,
  );

  const timing: RoleTiming =
    isInstantOrFlash || (hasInstantActivatedAbility && !isPassiveDamageEngineCard(fact, text))
      ? "instant-speed"
      : isPermanent && hasTriggerOrStatic
        ? "static-or-triggered"
        : "sorcery-speed";

  const isOpponentDriven =
    efficiencyHint !== "passive-engine" &&
    (majorCategory === "draw-selection"
      ? /\bwhenever\s+(?:an?\s+)?(?:opponent|player)\s+(?:casts?|draws?|plays?|searches?|activates?|taps?)[^.\n]*\bdraw\b/i.test(
          text,
        )
      : /\bwhenever\s+(?:an?\s+)?opponent\s+(?:casts?|draws?|plays?|searches?|activates?|taps?)\b/i.test(
          text,
        ) || /\bwhenever\s+a\s+player\s+casts?\b/i.test(text));

  const isSetupDependent =
    efficiencyHint === "passive-engine" ||
    (isPermanent &&
      !isOpponentDriven &&
      /\bwhenever\s+(?:you\s+cast|another\s+(?:creature|enchantment|artifact|permanent)|a\s+(?:creature|enchantment|artifact|land)\s+(?:you\s+control\s+)?enters|you\s+put\s+one\s+or\s+more\s+counters?)\b/i.test(
        text,
      ) &&
      !/\bwhen\s+(?:this\s+[a-z]+|~)\s+enters\b/i.test(text));

  const agency: RoleAgency = isOpponentDriven
    ? "opponent-driven"
    : isSetupDependent
      ? "setup-dependent"
      : "self-contained";

  if (majorCategory !== "draw-selection") {
    return { agency, timing };
  }

  if (fineRole === "impulse-draw" || fineRole === "topdeck-play") {
    return { agency, timing, drawQuality: "impulse-or-topdeck-play" };
  }

  // Parse lookDepth and cardsToHand for selection-plus-draw vs blind-draw vs pure-topdeck-selection.
  const scryM = /\b(?:scry|surveil)\s+(\d+|a|an|one|two|three|four|five|six|seven)\b/i.exec(text);
  const lookM =
    /\b(?:look\s+at|reveal)\s+the\s+top\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+cards?\b/i.exec(
      text,
    );
  const drawM =
    /\bdraw\s+(a|an|one|two|three|four|five|six|seven|\d+)\s+(?:additional\s+)?cards?\b/i.exec(
      text,
    );
  const putHandM =
    /\bput\s+(?:up\s+to\s+)?(\d+|one|two|three|four|five|all\s+[a-z]+\s+cards?)\s+(?:of\s+(?:them|those\s+cards)\s+)?into\s+your\s+hand\b/i.exec(
      text,
    );
  const putBackM =
    /\bput\s+(one|two|three|\d+)\s+cards?\s+from\s+your\s+hand\s+on\s+top\s+of\s+your\s+library\b/i.test(
      text,
    );

  const scryN = parseSmallCount(scryM?.[1]) ?? 0;
  const lookN = parseSmallCount(lookM?.[1]) ?? 0;
  const rawDrawN = parseSmallCount(drawM?.[1]) ?? (/\bdraw\s+a\s+card\b/i.test(text) ? 1 : 0);
  const putHandN = putHandM
    ? putHandM[1].toLowerCase().startsWith("all")
      ? 2
      : (parseSmallCount(putHandM[1]) ?? 1)
    : 0;

  let cardsToHand = Math.max(rawDrawN, putHandN);
  let lookDepth = Math.max(lookN, scryN + rawDrawN, rawDrawN);

  // Brainstorm / Sylvan Library pattern: draw 3 put 2 back => sees 3, nets 1 (selection-plus-draw!)
  if (putBackM && rawDrawN >= 2) {
    lookDepth = Math.max(lookDepth, rawDrawN);
    cardsToHand = Math.max(1, rawDrawN - 2);
  }

  let drawQuality: DrawQuality;
  if (cardsToHand === 0 && (scryN > 0 || lookN > 0 || fineRole === "card-selection")) {
    drawQuality = "pure-topdeck-selection";
  } else if (cardsToHand >= 1 && (lookDepth > cardsToHand || scryN > 0 || lookN > 0 || putBackM)) {
    drawQuality = "selection-plus-draw";
  } else {
    drawQuality = "blind-draw";
  }

  return {
    agency,
    timing,
    drawQuality,
    ...(lookDepth > 0 ? { lookDepth } : {}),
    cardsToHand,
  };
}

/**
 * Compute Moxfield-style card-type breakdown:
 * - Deck display / curve treats Artifact Lands (`Great Furnace`) as `Land` (nonland curve excludes them).
 * - Summary `typeBreakdown` counts multi-type cards under EACH of their front-face card types
 *   (e.g., `Great Furnace` adds +1 to both `Artifact` and `Land`).
 */
export function computeMoxfieldCardTypeBreakdown(cardFacts: readonly CardFactProfile[]): {
  counts: Record<string, number>;
  totalCardCopies: number;
  multiTypeCardCopies: number;
} {
  const counts: Record<string, number> = {};
  let totalCardCopies = 0;
  let multiTypeCardCopies = 0;
  const PRIMARY_TYPES = [
    "Creature",
    "Instant",
    "Sorcery",
    "Artifact",
    "Enchantment",
    "Planeswalker",
    "Battle",
    "Land",
  ];
  for (const fact of cardFacts) {
    totalCardCopies += fact.quantity;
    const frontTypes = fact.faces[0]?.cardTypes ?? [];
    const matched = PRIMARY_TYPES.filter((t) => frontTypes.includes(t));
    if (matched.length > 1) multiTypeCardCopies += fact.quantity;
    for (const t of matched) {
      counts[t] = (counts[t] ?? 0) + fact.quantity;
    }
  }
  return { counts, totalCardCopies, multiTypeCardCopies };
}

/**
 * Extract all 56 CommanderSalt-aligned fine roles (grouped under 8 major categories)
 * plus auxiliary card attribute tags from verified card facts, legacy B-01 capability signals,
 * mana producers, and cost reducers.
 */
export function extractFineRolesV3(params: {
  cardFacts: readonly CardFactProfile[];
  legacyRoles: readonly LegacyRoleSignal[];
  replacementDrawIds?: ReadonlySet<string>;
  boundEffects?: ReadonlyArray<{
    oracleId: string;
    definitionId: string;
    locator: string;
    effect: string;
    repeatable: boolean;
  }>;
  manaProducers: readonly ProducerSignal[];
  costReductions: readonly CostReductionSignal[];
}): {
  fineRoles: BasicFineRoleEntryV3[];
  fineRoleTotals: FineRoleTotal[];
  majorCategoryTotals: MajorCategoryTotal[];
  cardAttributes: CardAttributeEntry[];
} {
  const factByOracle = new Map(params.cardFacts.map((f) => [f.oracleId, f]));
  const producerByOracle = new Map(params.manaProducers.map((p) => [p.oracleId, p]));
  const costRedByOracle = new Map(params.costReductions.map((c) => [c.oracleId, c]));

  type Acc = {
    oracleId: string;
    zone: "main" | "command";
    quantity: number;
    fineRole: FineRole;
    repeatable: boolean;
    efficiencyHint: RoleEfficiencyHint;
    evidenceSource: BasicFineRoleEntryV3["evidenceSource"];
  };
  const dedup = new Map<string, Acc>();

  const add = (
    fact: CardFactProfile,
    fineRole: FineRole,
    opts?: {
      repeatable?: boolean;
      efficiencyHint?: RoleEfficiencyHint;
      evidenceSource?: BasicFineRoleEntryV3["evidenceSource"];
    },
  ) => {
    const key = `${fact.oracleId}::${fineRole}`;
    const prev = dedup.get(key);
    const rep = opts?.repeatable ?? false;
    const hint = opts?.efficiencyHint ?? "active";
    const src = opts?.evidenceSource ?? "rule-pattern";
    if (!prev) {
      dedup.set(key, {
        oracleId: fact.oracleId,
        zone: fact.zone,
        quantity: fact.quantity,
        fineRole,
        repeatable: rep,
        efficiencyHint: hint,
        evidenceSource: src,
      });
    } else {
      prev.repeatable = prev.repeatable || rep;
      if (prev.efficiencyHint !== "active" && hint === "active") {
        prev.efficiencyHint = "active";
      }
    }
  };

  const boundByInstruction = new Map<string, string>();
  for (const bound of params.boundEffects ?? []) {
    const fact = factByOracle.get(bound.oracleId);
    if (!fact) throw new Error("Role effect has no card fact: " + bound.oracleId);
    boundByInstruction.set(
      JSON.stringify([bound.oracleId, bound.definitionId, bound.locator]),
      bound.effect,
    );
    const mapped: Record<string, FineRole> = {
      reanimation: "reanimator",
      "player-protection": "protection-evasion",
      selection: "card-selection",
      "activation-lock": "stax",
      "exile-access": "impulse-draw",
      "top-library-access": "topdeck-play",
      "stack-redirection": "stack-redirect",
    };
    const fineRole = mapped[bound.effect];
    if (fineRole)
      add(fact, fineRole, { repeatable: bound.repeatable, evidenceSource: "capability-role" });
  }
  const handCantrips = new Set<string>();
  // 1. Lift verified B-01 capability roles directly into fine roles.
  for (const r of params.legacyRoles) {
    if (r.status === "unresolved") continue;
    const fact = factByOracle.get(r.oracleId);
    if (!fact) continue;
    const text = fullCardText(fact);

    const bound = boundByInstruction.get(JSON.stringify([r.oracleId, r.definitionId, r.locator]));
    if (bound === "timing-permission" && r.role === "draw-selection") continue;
    if (bound === "stack-displacement" && r.role === "interaction") continue;
    if (bound === "reanimation" && r.subRole === "graveyard-hate") continue;
    if (bound === "evasion" && r.subRole === "stax-lock") continue;

    if (r.role === "draw-selection") {
      if (r.roleId && params.replacementDrawIds?.has(r.roleId)) {
        handCantrips.add(r.oracleId);
        add(fact, "cantrip", { evidenceSource: "capability-role" });
      } else if (r.subRole === "card-selection") {
        add(fact, "card-selection", {
          repeatable: r.repeatable,
          evidenceSource: "capability-role",
        });
      } else if (
        /\bdiscard(?:s)?\s+(?:their|your|all\s+cards\s+in\s+their)\s+hand\b[^.\n]*\bdraw\b/i.test(
          text,
        )
      ) {
        add(fact, "wheel", { repeatable: r.repeatable, evidenceSource: "capability-role" });
        add(fact, "card-draw", { repeatable: r.repeatable, evidenceSource: "capability-role" });
      } else if (
        /\b(?:play|cast)\s+[^.\n]*\bfrom\s+the\s+top\s+of\s+your\s+library\b/i.test(text) &&
        (r.operation === "play-permission" || r.operation === "cast-permission")
      ) {
        add(fact, "topdeck-play", { repeatable: true, evidenceSource: "capability-role" });
      } else if (
        (r.operation === "play-permission" || r.operation === "cast-permission") &&
        /\bexile\b/i.test(text)
      ) {
        add(fact, "impulse-draw", { repeatable: r.repeatable, evidenceSource: "capability-role" });
      } else if (
        !r.repeatable &&
        fact.manaValue <= 2 &&
        /\bdraw\s+a\s+card\b/i.test(text) &&
        !/\bdraw\s+(?:two|three|four|five|x|\d+)\s+cards\b/i.test(text)
      ) {
        add(fact, "cantrip", { repeatable: false, evidenceSource: "capability-role" });
      } else {
        add(fact, "card-draw", { repeatable: r.repeatable, evidenceSource: "capability-role" });
      }
    } else if (r.role === "tutor") {
      const fine: FineRole =
        r.subRole === "utility-land-tutor"
          ? "utility-land-tutor"
          : r.subRole === "entomb-tutor"
            ? "entomb-tutor"
            : "nonland-tutor";
      add(fact, fine, { repeatable: r.repeatable, evidenceSource: "capability-role" });
    } else if (r.role === "recursion") {
      const mentionsGraveyard = /\bgraveyard\b/i.test(text);
      const isReanimate =
        /\breturn\s+[^.\n]*creature\s+cards?\s+from\s+(?:a|your|any|an\s+opponent['’]s)\s+graveyard\s+(?:to|onto)\s+the\s+battlefield\b/i.test(
          text,
        ) ||
        /\bput\s+[^.\n]*creature\s+cards?\s+from\s+(?:a|your|any|an\s+opponent['’]s)\s+graveyard\s+onto\s+the\s+battlefield\b/i.test(
          text,
        );
      const isSpellRec =
        /\b(?:instant|sorcery)\b[^.\n]*\b(?:from\s+your\s+graveyard|in\s+your\s+graveyard|gain\s+flashback|has\s+flashback)\b/i.test(
          text,
        ) ||
        /\b(?:flashback|escape)\b[^.\n]*\b(?:each\s+card|instant|sorcery)\b/i.test(text) ||
        /\bcast\s+[^.\n]*\bfrom\s+your\s+graveyard\b/i.test(text);
      if (isReanimate)
        add(fact, "reanimator", { repeatable: r.repeatable, evidenceSource: "capability-role" });
      if (isSpellRec)
        add(fact, "spell-recursion", {
          repeatable: r.repeatable,
          evidenceSource: "capability-role",
        });
      if (mentionsGraveyard && !isReanimate && !isSpellRec) {
        add(fact, "graveyard-recursion", {
          repeatable: r.repeatable,
          evidenceSource: "capability-role",
        });
      } else if (
        /\b(?:permanent|enchantment|artifact|land|card)\b[^.\n]*\bfrom\s+your\s+graveyard\b/i.test(
          text,
        )
      ) {
        add(fact, "graveyard-recursion", {
          repeatable: r.repeatable,
          evidenceSource: "capability-role",
        });
      }
    } else if (r.role === "mana-acceleration") {
      const prod = producerByOracle.get(r.oracleId);
      if (costRedByOracle.has(r.oracleId) && r.operation === "cost-reduction") {
        add(fact, "cost-reduction", { repeatable: true, evidenceSource: "cost-reduction" });
      } else if (prod) {
        const isFastMana = isTrueFastManaProducer(prod, fact);
        if (isFastMana)
          add(fact, "fast-mana", {
            repeatable: !prod.consumesSource,
            evidenceSource: "producer-feature",
          });
        if (prod.consumesSource) {
          add(fact, "ritual-burst", { repeatable: false, evidenceSource: "producer-feature" });
        }
        if (!isFastMana || !prod.consumesSource) {
          add(fact, "ramp", {
            repeatable: !prod.consumesSource,
            evidenceSource: "producer-feature",
          });
        }
      } else {
        add(fact, "ramp", { repeatable: r.repeatable, evidenceSource: "capability-role" });
      }
    } else if (r.role === "interaction") {
      if (r.subRole === "board-wipe") {
        add(fact, "board-wipe", { repeatable: r.repeatable, evidenceSource: "capability-role" });
      } else if (r.subRole === "counterspell") {
        add(fact, "counterspell", { repeatable: r.repeatable, evidenceSource: "capability-role" });
      } else if (r.subRole === "graveyard-hate") {
        add(fact, "graveyard-hate", {
          repeatable: r.repeatable,
          evidenceSource: "capability-role",
        });
      } else if (r.subRole === "stax-lock") {
        add(fact, "stax", { repeatable: r.repeatable, evidenceSource: "capability-role" });
      } else if (r.subRole === "theft-control") {
        add(fact, "theft", { repeatable: r.repeatable, evidenceSource: "capability-role" });
      } else if (r.subRole === "protection") {
        const isRedirect = text
          .split(/\r?\n/)
          .some(
            (line) =>
              /\b(?:choose\s+new\s+targets?\s+for\s+(?:target|that)\s+(?:spell|ability)|change\s+(?:a\s+|the\s+)?(?:single\s+)?target\s+of\s+target)\b/i.test(
                line,
              ) &&
              !/\bchoose\s+new\s+targets?\s+for\s+(?:any\s+of\s+)?the\s+cop(?:y|ies)\b/i.test(line),
          );
        if (isRedirect) {
          add(fact, "stack-redirect", {
            repeatable: r.repeatable,
            evidenceSource: "capability-role",
          });
        }
        add(fact, "protection-evasion", {
          repeatable: r.repeatable,
          evidenceSource: "capability-role",
        });
      } else if (r.subRole === "single-removal") {
        const isEdict =
          /\b(?:target\s+opponent|each\s+opponent|defending\s+player)\s+sacrifices?\b/i.test(text);
        if (isEdict) {
          add(fact, "edict", { repeatable: r.repeatable, evidenceSource: "capability-role" });
        } else {
          const passiveEngine = isPassiveDamageEngineCard(fact, text);
          add(fact, "spot-removal", {
            repeatable: r.repeatable,
            efficiencyHint: passiveEngine ? "passive-engine" : "active",
            evidenceSource: "capability-role",
          });
        }
      }
    }
  }

  // 2. Producer & cost-reduction enrichment (mana-fixing, mana-doubler, fast-mana, ramp).
  for (const prod of params.manaProducers) {
    const fact = factByOracle.get(prod.oracleId);
    if (!fact) continue;
    const isFastMana = isTrueFastManaProducer(prod, fact);
    if (isFastMana)
      add(fact, "fast-mana", {
        repeatable: !prod.consumesSource,
        evidenceSource: "producer-feature",
      });
    if (prod.consumesSource)
      add(fact, "ritual-burst", { repeatable: false, evidenceSource: "producer-feature" });
    if (!prod.consumesSource)
      add(fact, "ramp", { repeatable: true, evidenceSource: "producer-feature" });
    const colored = prod.producedColors.filter((c) => c !== "C");
    if (colored.length >= 2) {
      add(fact, "mana-fixing", {
        repeatable: !prod.consumesSource,
        evidenceSource: "producer-feature",
      });
    }
  }
  for (const cr of params.costReductions) {
    const fact = factByOracle.get(cr.oracleId);
    if (fact) add(fact, "cost-reduction", { repeatable: true, evidenceSource: "cost-reduction" });
  }

  // 3. Universal MTG rule-pattern classification for all remaining fine roles & attributes across all cards.
  const cardAttributes: CardAttributeEntry[] = [];
  for (const fact of params.cardFacts) {
    const text = fullCardText(fact);
    const land = isFrontLand(fact);
    const attrs: CardAttributeTag[] = [];

    // Auxiliary non-role attributes (per owner confirmation: not in the 56 functional roles).
    if (
      /\bis\s+in\s+your\s+opening\s+hand,\s+you\s+may\s+(?:begin\s+the\s+game\s+with|reveal\s+it)\b/i.test(
        text,
      )
    ) {
      attrs.push("pregame");
    }
    if (/\ba\s+deck\s+can\s+have\s+any\s+number\s+of\s+cards\s+named\b/i.test(text)) {
      attrs.push("any-number-of");
    }
    if (!land && isFreeAltCostFact(fact)) {
      attrs.push("free-alt-cost");
    }
    if (attrs.length > 0) {
      cardAttributes.push({ oracleId: fact.oracleId, attributes: attrs });
    }

    // --- Mana-Acceleration fine roles ---
    if (land && classifyFastManaLand(fact) !== null) {
      add(fact, "fast-mana", { repeatable: !/\bsacrifice\b/i.test(text) });
    }
    if (
      /\bwhenever\s+you\s+tap\s+a\s+(?:land|permanent|[a-z]+)\s+for\s+mana[^.\n]*\badds?\s+(?:an\s+additional|one\s+additional|twice|triple)\b/i.test(
        text,
      ) ||
      /\bif\s+you\s+tap\s+a\s+permanent\s+for\s+mana,\s+it\s+produces\s+(?:twice|three\s+times)\b/i.test(
        text,
      )
    ) {
      add(fact, "mana-doubler", { repeatable: true });
    }
    const textLines = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const OPPONENT_TOKEN_CREATOR_RX =
      /\b(?:an\s+opponent|each\s+opponent|target\s+opponent|that\s+player|its\s+controller|that\s+(?:spell|creature|permanent)['’]s\s+controller)\s+creates?\b/i;

    if (
      (land && fact.producedMana.filter((c) => c !== "C").length >= 2) ||
      /\badd\s+(?:one\s+mana\s+of\s+any\s+color|mana\s+of\s+any\s+color)\b/i.test(text) ||
      /\blands\s+you\s+control\s+(?:have|are\s+every\s+basic\s+land\s+type)\b/i.test(text) ||
      textLines.some(
        (line) =>
          /\b(?:create|creates)\s+[^.\n]*\btreasure\b/i.test(line) &&
          !OPPONENT_TOKEN_CREATOR_RX.test(line),
      ) ||
      /\bevery\s+basic\s+land\s+type\b/i.test(text)
    ) {
      add(fact, "mana-fixing", { repeatable: true });
    }

    // --- Draw-Selection fine roles ---
    if (
      !land &&
      /\b(?:play\s+lands|cast\s+[^.\n]*spells?)\s+from\s+the\s+top\s+of\s+your\s+library\b/i.test(
        text,
      )
    ) {
      add(fact, "topdeck-play", { repeatable: true });
    }
    // Multi-library free-cast value engines (e.g. Etali, Primal Conqueror: exile top until nonland from each player & cast free).
    if (
      !land &&
      /\beach\s+player\s+exiles?\s+cards?\s+from\s+the\s+top\s+of\s+their\s+library\b[^\n]{0,180}\byou\s+may\s+cast\b[^\n]{0,120}\bwithout\s+paying\b/i.test(
        text,
      )
    ) {
      add(fact, "impulse-draw", {
        repeatable: !hasCardType(fact, "Instant") && !hasCardType(fact, "Sorcery"),
      });
    }
    const isTopdeckBattlefieldDeployOnly = (line: string): boolean =>
      /\blook\s+at\s+the\s+top\b[^.\n]*\bput\b[^.\n]*\bonto\s+the\s+battlefield\b/i.test(line) &&
      !/\b(?:into|to)\s+your\s+hand\b|\bon\s+top\s+of\s+your\s+library\b/i.test(line);
    if (
      !land &&
      (/\bscry\s+\d+\b/i.test(text) ||
        /\bsurveil\s+\d+\b/i.test(text) ||
        textLines.some(
          (line) =>
            /\blook\s+at\s+the\s+top\s+(?:\d+|two|three|four|five|six|seven|eight|nine|ten|card)\b/i.test(
              line,
            ) && !isTopdeckBattlefieldDeployOnly(line),
        ) ||
        (/\bdraw\s+(?:two|three|four|\d+)\s+(?:additional\s+)?cards?\b/i.test(text) &&
          /\bput\s+(?:one|two|three|\d+)\s+cards?\s+from\s+your\s+hand\s+on\s+top\s+of\s+your\s+library\b/i.test(
            text,
          ))) &&
      !/\bsearch\s+your\s+library\b/i.test(text)
    ) {
      add(fact, "card-selection", {
        repeatable: /\bwhenever\b|\{T\}:|\bat\s+the\s+beginning\b/i.test(text),
      });
    }
    if (
      !land &&
      /\bwhenever\s+(?:an?\s+)?opponent\s+(?:casts?|draws?|plays?)\b[^.\n]*\bdraw\s+(?:a|an|one|two|\d+)\s+cards?\b/i.test(
        text,
      )
    ) {
      add(fact, "card-draw", { repeatable: true });
    }

    // --- Interaction fine roles ---
    if (
      !land &&
      textLines.some(
        (line) =>
          !(
            params.boundEffects && /\bdraw\b[^.\n]*\bunless\b|\bmay pay\b[^\n]*\bdraw\b/i.test(line)
          ) &&
          ((/\bunless\s+(?:that\s+player|they|its\s+controller)\s+pays?\s+\{[^}]+\}/i.test(line) &&
            !/\bcounter\s+target\b[^.\n]*\bunless\b/i.test(line)) ||
            /\b(?:that|the)\s+(?:player|opponent)\s+may\s+pay\s+\{[^}]+\}\.\s+if\s+(?:that|the)\s+(?:player|opponent)\s+doesn['’]t\b/i.test(
              line,
            ) ||
            (/\b(?:spells?|activated\s+abilities)\b[^.\n]*\bcost(?:s)?\s+\{[^}]+\}\s+more\b/i.test(
              line,
            ) &&
              !/\bthis\s+spell\s+costs?\b/i.test(line)) ||
            /\bcosts?\s+(?:at\s+least\s+)?three\s+mana\s+to\s+cast\b/i.test(line)),
      )
    ) {
      add(fact, "taxes", { repeatable: true });
    }
    if (
      !land &&
      (/\bactivated\s+abilities\b[^.\n]*\bcan['’]t\s+be\s+activated\b/i.test(text) ||
        /\bno\s+colored\s+mana\s+was\s+spent\s+to\s+cast\s+it,\s+counter\b/i.test(text) ||
        /\bproduces?\s+\{C\}\s+instead\b/i.test(text))
    ) {
      add(fact, "stax", { repeatable: true });
    }
    if (
      !land &&
      textLines.some(
        (line) =>
          /\b(?:choose\s+new\s+targets?\s+for\s+(?:target|that)\s+(?:spell|ability)|change\s+(?:a\s+|the\s+)?(?:single\s+)?target\s+of\s+target)\b/i.test(
            line,
          ) &&
          !/\bchoose\s+new\s+targets?\s+for\s+(?:any\s+of\s+)?the\s+cop(?:y|ies)\b/i.test(line),
      )
    ) {
      add(fact, "stack-redirect", {
        repeatable: !hasCardType(fact, "Instant") && !hasCardType(fact, "Sorcery"),
      });
      add(fact, "protection-evasion", {
        repeatable: !hasCardType(fact, "Instant") && !hasCardType(fact, "Sorcery"),
      });
    }
    if (
      !land &&
      (/\bdestroy\s+all\s+lands\b/i.test(text) ||
        (/\bnonbasic\s+lands\s+are\s+(?:mountains|islands|swamps|plains|forests)\b/i.test(text) &&
          !/\bin\s+addition\b/i.test(text)) ||
        /\breturn\s+all\s+lands\s+to\s+their\s+owners['’]\s+hands\b/i.test(text) ||
        /\bplayers\s+can['’]t\s+untap\s+more\s+than\s+one\s+land\b/i.test(text))
    ) {
      add(fact, "mld", {
        repeatable:
          hasCardType(fact, "Enchantment") ||
          hasCardType(fact, "Artifact") ||
          hasCardType(fact, "Creature"),
      });
    }
    if (
      !land &&
      (/\bcreatures\s+can['’]t\s+attack\s+you\s+unless\b/i.test(text) ||
        /\bprevent\s+all\s+combat\s+damage\s+that\s+would\s+be\s+dealt\s+to\s+you\b/i.test(text) ||
        /\byou\s+have\s+shroud\b|\byou\s+have\s+hexproof\b/i.test(text))
    ) {
      add(fact, "pillowfort", { repeatable: true });
    }
    if (
      !land &&
      (/\bgoad\b/i.test(text) ||
        /\bstun\s+counter/i.test(text) ||
        /\bdoesn['’]t\s+untap\s+during\s+its\s+controller['’]s\s+next\s+untap\s+step\b/i.test(
          text,
        ) ||
        /\battacks?\s+each\s+combat\s+if\s+able\b/i.test(text))
    ) {
      add(fact, "goad-control", { repeatable: /\bwhenever\b|\{T\}:/i.test(text) });
    }
    if (
      !land &&
      /\beach\s+opponent\s+discards?\b|\btarget\s+opponent\s+discards?\b|\bmaximum\s+hand\s+size\s+is\s+reduced\b/i.test(
        text,
      ) &&
      !/\bdiscard(?:s)?\s+(?:their|all\s+cards\s+in\s+their)\s+hand\b[^.\n]*\bdraw\b/i.test(text)
    ) {
      add(fact, "hand-disruption", { repeatable: /\bwhenever\b|reduced\s+by/i.test(text) });
    }
    if (
      !land &&
      (/(?<!(?:opponent|player)\s+)\bgain\s+control\s+of\s+target\b/i.test(text) ||
        /\bexile\s+the\s+top\s+card\s+of\s+(?:that|target|each)\s+(?:player['’]s|opponent['’]s)\s+library\b[^.\n]*\b(?:you\s+may\s+cast|you\s+may\s+play)\b/i.test(
          text,
        ))
    ) {
      add(fact, "theft", { repeatable: /\bwhenever\b|\{T\}:/i.test(text) });
    }
    if (!land && /\b(?:target\s+opponent|each\s+opponent)\s+sacrifices?\b/i.test(text)) {
      add(fact, "edict", { repeatable: /\bwhenever\b/i.test(text) });
    }
    // Passive triggered damage engines (e.g., Warstorm Surge, All Will Be One): tag BOTH burn-drain AND passive-engine spot-removal.
    if (!land && isPassiveDamageEngineCard(fact, text)) {
      add(fact, "spot-removal", { repeatable: true, efficiencyHint: "passive-engine" });
      add(fact, "burn-drain", { repeatable: true });
    }

    // --- Win-Condition fine roles ---
    if (
      /\byou\s+win\s+the\s+game\b|\btarget\s+(?:player|opponent)\s+loses\s+the\s+game\b/i.test(
        text,
      ) ||
      (/\bstorm\b/i.test(text) &&
        (/\bdeals?\s+\d+\s+damage\s+to\s+any\s+target\b/i.test(text) ||
          /\bmills?\s+(?:three|\d+)\s+cards\b/i.test(text)))
    ) {
      add(fact, "alt-wincon", { repeatable: false });
    }
    if (
      !land &&
      (/\beach\s+opponent\s+loses?\s+(?:\d+|x)\s+life\b/i.test(text) ||
        /\bdeals?\s+(?:(?:[2-9]|\d{2,}|x|that\s+much)\s+damage|damage\s+equal\s+to\s+[^.\n]+?)\s+to\s+(?:each\s+opponent|target\s+opponent|any\s+target)\b/i.test(
          text,
        ) ||
        /\bdeals?\s+1\s+damage\s+to\s+each\s+opponent\b/i.test(text) ||
        /\btarget\s+opponent\s+loses?\s+half\s+their\s+life\b/i.test(text)) &&
      !/\bcreature\s+only\b/i.test(text)
    ) {
      add(fact, "burn-drain", { repeatable: /\bwhenever\b|\{T\}:/i.test(text) });
    }
    if (
      !land &&
      (/\bwhenever\s+an?\s+(?:opponent|player)\b[^.\n]*\b(?:that\s+player|each\s+opponent|an?\s+opponent)\s+(?:loses?\s+(?:\d+|half\s+their)\s+life)\b/i.test(
        text,
      ) ||
        /\bwhenever\s+an?\s+(?:opponent|player)\b[^.\n]*\bdeals?\s+\d+\s+damage\s+to\s+(?:that\s+player|each\s+opponent)\b/i.test(
          text,
        ) ||
        /\bat\s+the\s+beginning\s+of\s+your\s+end\s+step[^.\n]*\beach\s+opponent\s+loses\b/i.test(
          text,
        ) ||
        /\bif\s+enchanted\s+player\s+would\s+lose\s+life\b/i.test(text) ||
        /\bplayers\s+can['’]t\s+gain\s+life\b/i.test(text))
    ) {
      add(fact, "group-slug", { repeatable: true });
    }
    if (!land && /\b(?:target\s+player|each\s+opponent|target\s+opponent)\s+mills?\b/i.test(text)) {
      add(fact, "mill", { repeatable: /\bwhenever\b/i.test(text) });
    }
    if (
      !land &&
      /\b(?:infect|toxic\s+\d+|poisonous\s+\d+|gets?\s+(?:a|an|\d+)\s+poison\s+counters?)\b/i.test(
        text,
      )
    ) {
      add(fact, "poison", { repeatable: true });
    }
    if (
      !land &&
      !hasCardType(fact, "Instant") &&
      !hasCardType(fact, "Sorcery") &&
      ((/\b(?:other\s+)?creatures\s+you\s+control\s+get\s+\+\d+\/\+\d+\b/i.test(text) &&
        !/\buntil\s+end\s+of\s+turn\b/i.test(text)) ||
        /\bcreatures\s+you\s+control\s+have\s+base\s+power\s+and\s+toughness\s+equal\s+to\b/i.test(
          text,
        ))
    ) {
      add(fact, "anthem", { repeatable: true });
    }
    if (
      !land &&
      (/\bcreatures\s+you\s+control\s+get\s+\+(?:[2-9]|x|\d{2,})\/\+(?:[2-9]|x|\d{2,})[^.\n]*\b(?:trample|haste|flying)\b/i.test(
        text,
      ) ||
        /\bcreatures\s+you\s+control\s+have\s+trample\b/i.test(text))
    ) {
      add(fact, "overrun", {
        repeatable: !hasCardType(fact, "Sorcery") && !hasCardType(fact, "Instant"),
      });
    }
    if (
      !land &&
      ((hasSubtype(fact, "Equipment") &&
        !/\bequipped\s+creature\s+gets\s+\+\d+\/-\d+\b/i.test(text) &&
        /\bequipped\s+creature\s+(?:gets\s+\+(?:[1-9]\d*|x)\/\+(?:\d+|x)|has\s+[^.\n]*\b(?:double\s+strike|trample|lifelink|hexproof|indestructible|deathtouch|flying|menace|vigilance|first\s+strike|shroud|protection)\b)/i.test(
          text,
        )) ||
        (hasSubtype(fact, "Aura") &&
          /\benchanted\s+creature\s+gets\s+\+(?:[1-9]\d*|x)\/\+(?:\d+|x)\b/i.test(text)))
    ) {
      add(fact, "voltron", { repeatable: true });
    }
    if (!land && /\badditional\s+combat\s+phase\b/i.test(text)) {
      add(fact, "extra-combats", { repeatable: /\bwhenever\b|\{[^}]+\}:/i.test(text) });
    }

    // --- Engine-Synergy fine roles ---
    if (
      !land &&
      (textLines.some(
        (line) =>
          /\bcreate(?:s)?\s+(?:a|an|one|two|three|four|x|\d+)\s+[^.\n]*\btokens?\b/i.test(line) &&
          !OPPONENT_TOKEN_CREATOR_RX.test(line),
      ) ||
        /\bif\s+[^.\n]*tokens?\s+would\s+be\s+created\b|\bif\s+an\s+effect\s+would\s+create\s+one\s+or\s+more\s+tokens\b/i.test(
          text,
        ))
    ) {
      add(fact, "tokens", { repeatable: /\bwhenever\b|\{T\}:|twice\s+that\s+many/i.test(text) });
    }
    if (
      !land &&
      (/\btwice\s+that\s+many\b/i.test(text) ||
        /\bplus\s+one\s+of\s+each\s+of\s+those\s+kinds\b|\bthat\s+many\s+plus\s+one\s+\+1\/\+1\s+counters\b/i.test(
          text,
        ) ||
        /\btriggers?\s+an\s+additional\s+time\b/i.test(text) ||
        /\bcopy\s+it\s+that\s+many\s+times\s+plus\s+an\s+additional\s+time\b/i.test(text))
    ) {
      add(fact, "multipliers", { repeatable: true });
    }
    if (
      !land &&
      (/\bcopy\s+(?:target\s+|that\s+|the\s+|it\b)[^.\n]*(?:instant|sorcery|spell)\b/i.test(text) ||
        /\bconspire\b|\bwhenever\s+you\s+cast\s+your\s+first\s+instant\s+or\s+sorcery[^.\n]*\bcopy\b/i.test(
          text,
        ) ||
        /\bwhenever\s+a\s+player\s+casts\s+a\s+card[^.\n]*\bcopy\s+the\s+other\b/i.test(text) ||
        /\bif\s+you\s+would\s+copy\s+a\s+spell\b/i.test(text))
    ) {
      add(fact, "spell-copy", {
        repeatable: !hasCardType(fact, "Instant") && !hasCardType(fact, "Sorcery"),
      });
    }
    if (!land && /\+1\/\+1\s+counter/i.test(text)) {
      add(fact, "plus-one-counters", { repeatable: /\bwhenever\b|\{[^}]+\}:|instead/i.test(text) });
    }
    if (
      !land &&
      ((/\bwhenever\s+(?:a|another)\s+creature\s+(?:you\s+control\s+)?dies\b/i.test(text) &&
        !/\bwhenever\s+(?:a|another)\s+creature\s+(?:you\s+control\s+)?dies,\s*untap\s+this\s+creature\b/i.test(
          text,
        )) ||
        /\bsacrifice\s+(?:a|another)\s+(?:creature|enchantment|permanent)\s*:/i.test(text))
    ) {
      add(fact, "aristocrats", { repeatable: true });
    }
    if (
      !land &&
      (/\bwhenever\s+(?:an\s+enchantment|you\s+cast\s+an\s+enchantment|you\s+unlock\s+a\s+door)\b/i.test(
        text,
      ) ||
        /\beerie\s*[—–-]/i.test(text) ||
        /\bconstellation\s*[—–-]/i.test(text) ||
        /\bfor\s+each\s+enchantment\s+you\s+control\b/i.test(text) ||
        /\bunlock\s+a\s+locked\s+door\b|\block\s+or\s+unlock\b/i.test(text) ||
        /\bput\s+all\s+enchantment\s+cards\b/i.test(text))
    ) {
      add(fact, "enchantress", { repeatable: true });
    }
    if (
      /\blandfall\s*[—–-]/i.test(text) ||
      /\bwhenever\s+a\s+land\s+you\s+control\s+enters\b/i.test(text) ||
      /\byou\s+may\s+play\s+(?:an\s+additional|\d+\s+additional)\s+lands?\b/i.test(text) ||
      /\bfor\s+each\s+(?:land|gate)\s+you\s+control\b/i.test(text) ||
      /\bevery\s+basic\s+land\s+type\b/i.test(text) ||
      /\bplay\s+lands\s+[^.\n]*from\s+(?:the\s+top\s+of\s+your\s+library|your\s+graveyard)\b/i.test(
        text,
      )
    ) {
      add(fact, "lands-matter", { repeatable: true });
    }
    if (
      !land &&
      (/\bchoose\s+a\s+creature\s+type\b/i.test(text) ||
        /\bother\s+(?:oozes|elves|goblins|zombies|dragons|vampires|slivers|angels|wizards|merfolk|knights|soldiers|cats|dogs|dinosaurs|demons|spirits|faeries|rats|squirrels|knights)\s+you\s+control\b/i.test(
          text,
        ) ||
        /\bfor\s+each\s+other\s+(?:ooze|elf|goblin|zombie|dragon|vampire|sliver|angel|wizard|merfolk)\s+you\s+control\b/i.test(
          text,
        ))
    ) {
      add(fact, "kindred", { repeatable: true });
    }
    if (
      hasCardType(fact, "Planeswalker") ||
      /\bloyalty\s+abilit(?:y|ies)\b|\bplaneswalkers?\s+you\s+control\b/i.test(text)
    ) {
      add(fact, "superfriends", { repeatable: true });
    }
    if (
      !land &&
      /\bexile\s+(?:target|up\s+to\s+\w+|another)\s+[^.\n]*(?:creature|permanent)[^.\n]*then\s+return\s+(?:it|that\s+card|them)\s+to\s+the\s+battlefield\b/i.test(
        text,
      )
    ) {
      add(fact, "blink", {
        repeatable: !hasCardType(fact, "Instant") && !hasCardType(fact, "Sorcery"),
      });
    }
    if (
      !land &&
      /\b(?:target\s+non-?aura\s+enchantment|each\s+other\s+non-?aura\s+enchantment|artifacts\s+you\s+control|lands\s+you\s+control)\s+(?:becomes?|are)\s+(?:a\s+)?creatures?\b/i.test(
        text,
      )
    ) {
      add(fact, "animate", { repeatable: true });
    }

    // --- Utility-Tempo fine roles ---
    if (
      !land &&
      ((/\bwithout\s+paying\s+(?:its|their)\s+mana\s+cost\b/i.test(text) &&
        !/\b(?:they|its\s+controller|that\s+player)\s+may\s+cast\s+that\s+card\s+without\s+paying\b/i.test(
          text,
        )) ||
        /\bput\s+(?:a|an|up\s+to\s+\w+|any\s+number\s+of)\s+(?:[^.\n]*\b)?(?:creature|artifact|enchantment|permanent)\s+cards?\s+from\s+your\s+hand\s+onto\s+the\s+battlefield\b/i.test(
          text,
        ) ||
        /\b(?:reveal|look\s+at)\b[^.\n]*\btop\b[^.\n]*\byour\s+library\b[^.\n]*\bput\b[^.\n]*\b(?:creature|permanent)\s+card[^.\n]*\bonto\s+the\s+battlefield\b/i.test(
          text,
        ) ||
        /\bput\s+[^.\n]*onto\s+the\s+battlefield\s+without\s+paying\b/i.test(text) ||
        /\bripple\s+\d+\b|\bcascade\b|\bdiscover\s+\d+\b/i.test(text)) &&
      !/\byou\s+may\s+cast\s+this\s+spell\s+without\s+paying\s+its\s+mana\s+cost\b/i.test(text)
    ) {
      add(fact, "cheat-into-play", {
        repeatable: !hasCardType(fact, "Instant") && !hasCardType(fact, "Sorcery"),
      });
    }
    if (
      !land &&
      /\btake\s+an\s+(?:extra|additional)\s+turn\b/i.test(text) &&
      !/\btarget\s+opponent\s+takes?\s+an\s+extra\s+turn\b/i.test(text)
    ) {
      add(fact, "extra-turns", { repeatable: false });
    }
    if (
      !land &&
      (/\b(?:will\s+of\s+the\s+council|council['’]s\s+dilemma|tempting\s+offer|an\s+opponent\s+chooses\s+(?:two|one)\s+of\s+them)\b/i.test(
        text,
      ) ||
        /\beach\s+player\s+(?:draws?|may\s+put\s+a\s+land|creates?\s+a\s+token)\b/i.test(text))
    ) {
      add(fact, "politics-grouphug", {
        repeatable: /\bwhenever\b|\bat\s+the\s+beginning\b/i.test(text),
      });
    }
    if (
      !land &&
      (/\bcreate\s+a\s+token\s+that['’]s\s+a\s+copy\s+of\b/i.test(text) ||
        /\benter(?:s)?\s+(?:the\s+battlefield\s+)?as\s+a\s+copy\s+of\b/i.test(text) ||
        /\bbecomes?\s+a\s+copy\s+of\s+(?:another\s+)?target\s+creature\b/i.test(text))
    ) {
      add(fact, "clone", { repeatable: /\bwhenever\b|\{[^}]+\}:/i.test(text) });
    }
  }

  const fineRoles: BasicFineRoleEntryV3[] = [...dedup.values()]
    .map((acc) => {
      const majorCategory = FINE_ROLE_TO_MAJOR[acc.fineRole];
      const fact = factByOracle.get(acc.oracleId);
      const structuralTraits =
        acc.fineRole === "cantrip" && handCantrips.has(acc.oracleId)
          ? {
              timing: "instant-speed",
              agency: "self-contained",
              drawQuality: "blind-draw",
              cardsToHand: 1,
            }
          : fact
            ? deriveRoleStructuralTraits({
                fact,
                text: fullCardText(fact),
                fineRole: acc.fineRole,
                majorCategory,
                efficiencyHint: acc.efficiencyHint,
              })
            : undefined;
      return basicFineRoleEntryV3Schema.parse({
        entryId: hash({ oracleId: acc.oracleId, majorCategory, fineRole: acc.fineRole }),
        oracleId: acc.oracleId,
        zone: acc.zone,
        quantity: acc.quantity,
        majorCategory,
        fineRole: acc.fineRole,
        repeatable: acc.repeatable,
        efficiencyHint: acc.efficiencyHint,
        ...(structuralTraits ? { structuralTraits } : {}),
        evidenceSource: acc.evidenceSource,
      });
    })
    .sort(
      (a, b) =>
        a.majorCategory.localeCompare(b.majorCategory) ||
        a.fineRole.localeCompare(b.fineRole) ||
        a.oracleId.localeCompare(b.oracleId),
    );

  // Aggregate per fine role & per major category (deduped by oracleId within each major category).
  const byFine = new Map<FineRole, Map<string, { qty: number; rep: boolean }>>();
  const byMajor = new Map<MajorRoleCategory, Map<string, number>>();
  for (const entry of fineRoles) {
    const fMap = byFine.get(entry.fineRole) ?? new Map();
    const prevF = fMap.get(entry.oracleId);
    fMap.set(entry.oracleId, { qty: entry.quantity, rep: Boolean(prevF?.rep || entry.repeatable) });
    byFine.set(entry.fineRole, fMap);

    const mMap = byMajor.get(entry.majorCategory) ?? new Map();
    mMap.set(entry.oracleId, entry.quantity);
    byMajor.set(entry.majorCategory, mMap);
  }

  const fineRoleTotals: FineRoleTotal[] = ALL_FINE_ROLES.map((fineRole) => {
    const fMap = byFine.get(fineRole);
    const vals = fMap ? [...fMap.values()] : [];
    return {
      majorCategory: FINE_ROLE_TO_MAJOR[fineRole],
      fineRole,
      entities: vals.reduce((s, v) => s + v.qty, 0),
      oracles: fMap?.size ?? 0,
      repeatableEntities: vals.filter((v) => v.rep).reduce((s, v) => s + v.qty, 0),
    };
  }).filter((t) => t.oracles > 0);

  const majorCategoryTotals: MajorCategoryTotal[] = MAJOR_ROLE_CATEGORIES.map((majorCategory) => {
    const mMap = byMajor.get(majorCategory);
    const vals = mMap ? [...mMap.values()] : [];
    return {
      majorCategory,
      entities: vals.reduce((s, q) => s + q, 0),
      oracles: mMap?.size ?? 0,
    };
  });

  return { fineRoles, fineRoleTotals, majorCategoryTotals, cardAttributes };
}
