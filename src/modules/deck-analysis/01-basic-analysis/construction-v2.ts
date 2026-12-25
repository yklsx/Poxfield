import { z } from "zod";
import {
  NodeExecutionError,
  type AnalysisIssue,
  type CardFaceFact,
  type CommanderPolicy,
  type DeckValidationResult,
  type NodeManifest,
  type ResolvedDeckCard,
  type ResolvedDeckDraft,
} from "@/lib/workflow/contracts";
import {
  BASIC_LAND_SUBTYPES,
  analyzeCardFaces,
  extractPartnerVariant,
  extractPartnerWithName,
  getCommanderCopyLimit,
  hasChangeling,
  hasCompanionAbility,
  hasSubtypeInTypeLine,
  isCommanderEligible,
  isExactTimeLordDoctor,
  isLegendaryBackground,
  isValidCommanderPair,
  stripQuotedText,
  stripReminderText,
} from "@/modules/data-foundation/cr-rules";

export { stripReminderText };

export const I03_DECK_VALIDATE_V2_MANIFEST: NodeManifest = {
  nodeId: "I-03",
  version: "1.5.0",
  kind: "deterministic",
  responsibility:
    "Validate Commander deck construction independently with front-face eligibility, full pairing rules, official legality evidence, bounded copy limits, and companion-zone-only checks.",
  inputSchema: "ResolvedDeckDraft@1 + CommanderPolicy@1 + optional CompanionZone",
  outputSchema: "DeckValidationResult@1 + ConstructionEvidenceV3@1",
  dependencies: ["I-02"],
  cachePolicy: "resolved-draft-hash + companions-hash + policy-version + node-version",
  timeoutMs: 1_000,
  failurePolicy: "abort-workflow",
  owner: "workflow",
};

const VALID_COMMANDER_LEGALITY_STATUSES = ["legal", "not_legal", "banned", "restricted"] as const;
type CommanderLegalityStatus = (typeof VALID_COMMANDER_LEGALITY_STATUSES)[number];

export const constructionLegalityRecordV3Schema = z.strictObject({
  oracleId: z.string().min(1),
  name: z.string().min(1),
  zone: z.enum(["command", "main", "companion"]),
  quantity: z.number().int(),
  status: z.enum(VALID_COMMANDER_LEGALITY_STATUSES),
  locator: z.literal("legalities.commander"),
  disposition: z.enum(["legal", "owner-authorized-development-exception", "rejected"]),
});

export const constructionDevelopmentExceptionV3Schema = z.strictObject({
  oracleId: z.string().min(1),
  name: z.string().min(1),
  zone: z.enum(["command", "main", "companion"]),
  reason: z.string().min(1),
  releasedAt: z.string().min(1),
});

export const constructionEvidenceV3Schema = z.strictObject({
  schemaVersion: z.literal("ConstructionEvidenceV3@1"),
  structuralPolicyVersion: z.string().min(1),
  evaluatedAt: z.string().min(1),
  cardDataVersion: z.string().min(1).optional(),
  deckSize: z.number().int().nonnegative(),
  commanderCount: z.number().int().nonnegative(),
  companionCount: z.number().int().nonnegative(),
  commanderIdentity: z.array(z.enum(["W", "U", "B", "R", "G"])),
  commanderLegalities: z.array(constructionLegalityRecordV3Schema),
  developmentExceptions: z.array(constructionDevelopmentExceptionV3Schema),
});

export type ConstructionEvidenceV3 = z.infer<typeof constructionEvidenceV3Schema>;

export interface CommanderDevelopmentExceptionInput {
  oracleId: string;
  name: string;
  zone: "command" | "main" | "companion";
  quantity: number;
  reason: string;
  releasedAt: string;
}

export interface CommanderValidationV2Options {
  /** Cards placed specifically in the Companion zone (outside the 100-card starting deck). */
  companions?: readonly ResolvedDeckCard[];
  /** Optional card database version string for ConstructionEvidenceV3@1 provenance. */
  cardDataVersion?: string;
  /** Optional explicit owner-authorized unreleased card exceptions (development only). */
  allowedDevelopmentExceptions?: readonly CommanderDevelopmentExceptionInput[];
}

export interface CommanderValidationV2Bundle {
  validation: DeckValidationResult;
  constructionEvidence: ConstructionEvidenceV3;
}

const WUBRG = ["W", "U", "B", "R", "G"] as const;
const PERMANENT_TYPES = [
  "Artifact",
  "Battle",
  "Creature",
  "Enchantment",
  "Land",
  "Planeswalker",
] as const;
const SHAREABLE_NONLAND_TYPES = [
  "Artifact",
  "Battle",
  "Creature",
  "Enchantment",
  "Instant",
  "Kindred",
  "Planeswalker",
  "Sorcery",
] as const;
const KAHEERA_SUBTYPES = ["Cat", "Elemental", "Nightmare", "Dinosaur", "Beast"] as const;

function fail(code: string, message: string, policyVersion?: string, cardOracleId?: string): never {
  throw new NodeExecutionError({
    nodeId: "I-03",
    code,
    severity: "error",
    message,
    ...(policyVersion ? { policyVersion } : {}),
    ...(cardOracleId ? { cardOracleId } : {}),
  });
}

function makeIssue(
  policy: CommanderPolicy,
  severity: "error" | "warning",
  code: string,
  message: string,
  card?: Pick<ResolvedDeckCard, "oracleId">,
  path?: string,
  details?: Record<string, unknown>,
): AnalysisIssue {
  return {
    nodeId: "I-03",
    code,
    severity,
    message,
    policyVersion: policy.version,
    ...(card ? { cardOracleId: card.oracleId } : {}),
    ...(path ? { path } : {}),
    ...(details ? { details } : {}),
  };
}

function validatePolicy(policy: CommanderPolicy, evaluatedAt: string): void {
  if (
    !policy.version ||
    policy.format !== "commander" ||
    !Number.isInteger(policy.deckSize) ||
    policy.deckSize <= 0 ||
    !Number.isInteger(policy.maximumCommanders) ||
    policy.maximumCommanders <= 0
  ) {
    fail(
      "POLICY_INVALID",
      "Commander policy is missing required versioned fields.",
      policy.version,
    );
  }
  const evaluated = Date.parse(evaluatedAt);
  const from = Date.parse(policy.effectiveFrom);
  const through = policy.effectiveThrough === null ? null : Date.parse(policy.effectiveThrough);
  if (
    !Number.isFinite(evaluated) ||
    !Number.isFinite(from) ||
    (through !== null && !Number.isFinite(through))
  ) {
    fail("POLICY_INVALID", "Commander policy contains an invalid effective date.", policy.version);
  }
  if (evaluated < from || (through !== null && evaluated > through)) {
    fail(
      "POLICY_NOT_EFFECTIVE",
      "Commander policy is not effective at the evaluation time.",
      policy.version,
    );
  }
}

function getFrontFace(
  card: Pick<ResolvedDeckCard, "name" | "typeLine" | "oracleText"> &
    Partial<Pick<ResolvedDeckCard, "faceData" | "power" | "toughness" | "loyalty" | "manaCost">>,
): CardFaceFact {
  const first = card.faceData?.[0];
  if (first) return first;
  return {
    name: card.name.split(" // ")[0].trim(),
    manaCost: card.manaCost ?? null,
    typeLine: card.typeLine.split("//")[0].trim(),
    oracleText: card.oracleText ?? null,
    colors: [],
    power: card.power ?? null,
    toughness: card.toughness ?? null,
    loyalty: card.loyalty ?? null,
  };
}

function frontOracleLines(
  card: Pick<ResolvedDeckCard, "name" | "typeLine" | "oracleText"> &
    Partial<Pick<ResolvedDeckCard, "faceData">>,
): string[] {
  const raw = getFrontFace(card).oracleText ?? "";
  return stripReminderText(raw)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

/**
 * Determine the maximum allowed physical copies of a card in a Commander deck.
 * Delegates to the single CR 903 / 101.1 source of truth (`getCommanderCopyLimit`).
 */
export function copyLimitForCard(
  card: Pick<ResolvedDeckCard, "typeLine" | "oracleText"> &
    Partial<Pick<ResolvedDeckCard, "name" | "faceData">>,
): number {
  return getCommanderCopyLimit(card);
}

/** Extract exact "Partner with <Name>" via CR 903 single source of truth. */
export function partnerWithNameV2(
  card: Pick<ResolvedDeckCard, "oracleText"> &
    Partial<Pick<ResolvedDeckCard, "name" | "typeLine" | "faceData">>,
): string | null {
  return extractPartnerWithName(card);
}

/** Extract typed Partner variant label (CR 702.124f) via CR 903 single source of truth. */
export function partnerVariantV2(
  card: Pick<ResolvedDeckCard, "oracleText"> &
    Partial<Pick<ResolvedDeckCard, "name" | "typeLine" | "faceData">>,
): string | null {
  return extractPartnerVariant(card);
}

export function isLegendaryBackgroundV2(card: ResolvedDeckCard): boolean {
  return isLegendaryBackground(card);
}

export function isExactTimeLordDoctorV2(card: ResolvedDeckCard): boolean {
  return isExactTimeLordDoctor(card);
}

export function canBeCommanderV2(card: ResolvedDeckCard): boolean {
  return isCommanderEligible(card);
}

export function isValidCommanderPairV2(first: ResolvedDeckCard, second: ResolvedDeckCard): boolean {
  return isValidCommanderPair(first, second);
}

function hasCompanionAbilityV2(card: ResolvedDeckCard): boolean {
  return hasCompanionAbility(card);
}

function hasFrontSubtype(typeLine: string, subtype: string): boolean {
  return hasSubtypeInTypeLine(typeLine, subtype);
}

function hasChangelingV2(card: ResolvedDeckCard): boolean {
  return hasChangeling(card);
}

function isFrontLand(card: ResolvedDeckCard): boolean {
  return /\bLand\b/i.test(getFrontFace(card).typeLine);
}

function isFrontPermanent(card: ResolvedDeckCard): boolean {
  const frontType = getFrontFace(card).typeLine;
  return PERMANENT_TYPES.some((type) => new RegExp(`\\b${type}\\b`, "i").test(frontType));
}

function isFrontCreature(card: ResolvedDeckCard): boolean {
  return /\bCreature\b/i.test(getFrontFace(card).typeLine);
}

function cardNonlandTypes(card: ResolvedDeckCard): string[] {
  const analysis = analyzeCardFaces(card);
  const typeText = analysis.isSplitLike ? card.typeLine : analysis.frontFace.typeLine;
  return SHAREABLE_NONLAND_TYPES.filter((type) => new RegExp(`\\b${type}\\b`, "i").test(typeText));
}

function deckbuildingManaCostSymbols(card: ResolvedDeckCard): string[] {
  const analysis = analyzeCardFaces(card);
  const rawCost = analysis.isSplitLike
    ? analysis.faces.map((f) => f.manaCost ?? "").join("")
    : (analysis.frontFace.manaCost ?? card.manaCost ?? "");
  const matches = rawCost.match(/\{[^}]+\}/g) ?? [];
  return matches.map((sym) => sym.toUpperCase());
}

const ACTIVATED_KEYWORD_PATTERNS: readonly RegExp[] = [
  /\b(?:basic\s+land|plains|island|swamp|mountain|forest|land|artifact|creature|enchantment|instant|sorcery|planeswalker|wizard|sliver|demon|dragon|goblin|merfolk|zombie)?cycling\b/i,
  /\bequip\b/i,
  /\bcrew\s+\d+/i,
  /\bchannel\b/i,
  /\b(?:commander\s+)?ninjutsu\b/i,
  /\bforecast\b/i,
  /\boutlast\b/i,
  /\bscavenge\b/i,
  /\bunearth\b/i,
  /\bembalm\b/i,
  /\beternalize\b/i,
  /\bencore\b/i,
  /\btransmute\b/i,
  /\btransfigure\b/i,
  /\blevel up\b/i,
  /\bfortify\b/i,
  /\breconfigure\b/i,
  /\bsaddle\s+\d+/i,
  /\bstation\b/i,
  /\bexhaust\b/i,
  /\bboast\b/i,
  /\bbloodrush\b/i,
  /\breinforce\b/i,
  /\badapt\s+\d+/i,
];

function permanentHasActivatedAbility(card: ResolvedDeckCard): boolean {
  const front = getFrontFace(card);
  if (/\bPlaneswalker\b/i.test(front.typeLine)) return true;
  if (
    /\bLand\b/i.test(front.typeLine) &&
    BASIC_LAND_SUBTYPES.some((st) => hasFrontSubtype(front.typeLine, st))
  ) {
    return true;
  }
  const lines = frontOracleLines(card).map((line) => stripQuotedText(line));
  for (const line of lines) {
    // Standard Cost: Effect activated ability syntax (ignoring bulleted modal headers or empty cost)
    if (/^[^:•]+:/.test(line) && !/^(?:Companion|Chapter|Level)\b/i.test(line)) return true;
    if (ACTIVATED_KEYWORD_PATTERNS.some((rx) => rx.test(line))) return true;
  }
  return false;
}

function validateCompanionDeckbuildingRestriction(
  companion: ResolvedDeckCard,
  startingDeck: readonly ResolvedDeckCard[],
  policy: CommanderPolicy,
  path: string,
  errors: AnalysisIssue[],
  warnings: AnalysisIssue[],
): void {
  const frontName = getFrontFace(companion).name.trim().toLowerCase();
  const violators: string[] = [];

  if (frontName === "gyruda, doom of depths") {
    for (const card of startingDeck) {
      if (card.manaValue % 2 !== 0) violators.push(card.name);
    }
  } else if (frontName === "obosh, the preypiercer") {
    for (const card of startingDeck) {
      if (!isFrontLand(card) && card.manaValue % 2 !== 1) violators.push(card.name);
    }
  } else if (frontName === "keruga, the macrosage") {
    for (const card of startingDeck) {
      if (!isFrontLand(card) && card.manaValue < 3) violators.push(card.name);
    }
  } else if (frontName === "lurrus of the dream-den") {
    for (const card of startingDeck) {
      if (isFrontPermanent(card) && card.manaValue > 2) violators.push(card.name);
    }
  } else if (frontName === "jegantha, the wellspring") {
    for (const card of startingDeck) {
      const seen = new Set<string>();
      for (const sym of deckbuildingManaCostSymbols(card)) {
        if (seen.has(sym)) {
          violators.push(card.name);
          break;
        }
        seen.add(sym);
      }
    }
  } else if (frontName === "kaheera, the orphanguard") {
    for (const card of startingDeck) {
      if (!isFrontCreature(card)) continue;
      const frontType = getFrontFace(card).typeLine;
      const ok =
        hasChangelingV2(card) || KAHEERA_SUBTYPES.some((st) => hasFrontSubtype(frontType, st));
      if (!ok) violators.push(card.name);
    }
  } else if (frontName === "umori, the collector") {
    const nonlands = startingDeck.filter((card) => !isFrontLand(card));
    if (nonlands.length > 0) {
      let common = new Set(cardNonlandTypes(nonlands[0]));
      for (const card of nonlands.slice(1)) {
        const types = new Set(cardNonlandTypes(card));
        common = new Set([...common].filter((t) => types.has(t)));
      }
      if (common.size === 0) {
        errors.push(
          makeIssue(
            policy,
            "error",
            "COMPANION_RESTRICTION_VIOLATED",
            `${companion.name} requires all nonland cards in the starting deck to share a card type.`,
            companion,
            path,
          ),
        );
      }
    }
    return;
  } else if (frontName === "zirda, the dawnwaker") {
    for (const card of startingDeck) {
      if (isFrontPermanent(card) && !permanentHasActivatedAbility(card)) violators.push(card.name);
    }
  } else if (frontName === "yorion, sky nomad") {
    const total = startingDeck.reduce(
      (sum, card) =>
        sum + (Number.isSafeInteger(card.quantity) && card.quantity > 0 ? card.quantity : 0),
      0,
    );
    if (total < policy.deckSize + 20) {
      errors.push(
        makeIssue(
          policy,
          "error",
          "COMPANION_RESTRICTION_VIOLATED",
          `${companion.name} requires at least ${policy.deckSize + 20} cards in the starting deck, which is incompatible with a ${policy.deckSize}-card Commander deck.`,
          companion,
          path,
          { actual: total, requiredMinimum: policy.deckSize + 20 },
        ),
      );
    }
    return;
  } else if (frontName === "lutri, the spellchaser") {
    // Lutri's nonland singleton condition is covered by Commander's singleton rule (and Lutri itself is banned in Commander).
    return;
  } else {
    warnings.push(
      makeIssue(
        policy,
        "warning",
        "COMPANION_RESTRICTION_UNVERIFIED",
        `${companion.name} is in the companion zone, but its companion restriction is not in the built-in verifier and requires manual review.`,
        companion,
        path,
      ),
    );
    return;
  }

  if (violators.length > 0) {
    const uniqueViolators = [...new Set(violators)];
    errors.push(
      makeIssue(
        policy,
        "error",
        "COMPANION_RESTRICTION_VIOLATED",
        `${companion.name} companion restriction is violated by ${uniqueViolators.length} card(s) in the starting deck: ${uniqueViolators.slice(0, 5).join(", ")}${uniqueViolators.length > 5 ? ", ..." : ""}.`,
        companion,
        path,
        { violators: uniqueViolators },
      ),
    );
  }
}

/**
 * Upgraded I-03@1.5.0 validation with full independent rule enforcement and structured ConstructionEvidenceV3@1.
 */
export function validateCommanderDeckWithEvidenceV2(
  draft: ResolvedDeckDraft & { companions?: readonly ResolvedDeckCard[] },
  policy: CommanderPolicy,
  evaluatedAt: string,
  options: CommanderValidationV2Options = {},
): CommanderValidationV2Bundle {
  validatePolicy(policy, evaluatedAt);
  if (draft.unresolvedCardNames.length > 0 || draft.ambiguousCardNames.length > 0) {
    fail("UNRESOLVED_CARDS", "Every card must resolve uniquely before validation.", policy.version);
  }

  const companions = options.companions ?? draft.companions ?? [];
  const errors: AnalysisIssue[] = [];
  const warnings: AnalysisIssue[] = [];

  const zoneEntries: Array<{
    card: ResolvedDeckCard;
    zone: "command" | "main" | "companion";
    path: string;
  }> = [
    ...draft.commanders.map((card, index) => ({
      card,
      zone: "command" as const,
      path: `commanders[${index}]`,
    })),
    ...draft.mainboard.map((card, index) => ({
      card,
      zone: "main" as const,
      path: `mainboard[${index}]`,
    })),
    ...companions.map((card, index) => ({
      card,
      zone: "companion" as const,
      path: `companions[${index}]`,
    })),
  ];

  // 1. Validate positive integer quantities across all zones.
  for (const { card, path } of zoneEntries) {
    if (!Number.isSafeInteger(card.quantity) || card.quantity <= 0) {
      errors.push(
        makeIssue(
          policy,
          "error",
          "CARD_QUANTITY_INVALID",
          `${card.name} has invalid quantity ${card.quantity}; expected a positive integer.`,
          card,
          path,
          { actual: card.quantity },
        ),
      );
    }
  }

  // 2. Starting deck size (commanders + mainboard; companion is outside the 100-card starting deck).
  const startingDeck = [...draft.commanders, ...draft.mainboard];
  const deckSize = startingDeck.reduce(
    (sum, card) =>
      sum + (Number.isSafeInteger(card.quantity) && card.quantity > 0 ? card.quantity : 0),
    0,
  );
  if (deckSize !== policy.deckSize) {
    errors.push(
      makeIssue(
        policy,
        "error",
        "DECK_SIZE_MISMATCH",
        `Commander deck contains ${deckSize} cards; policy requires ${policy.deckSize}.`,
        undefined,
        "deck",
        { actual: deckSize, expected: policy.deckSize },
      ),
    );
  }

  // 3. Commander count, quantity, eligibility, and unified pairing validation.
  if (draft.commanders.length === 0 || draft.commanders.length > policy.maximumCommanders) {
    errors.push(
      makeIssue(
        policy,
        "error",
        "COMMANDER_COUNT_INVALID",
        `Commander count must be between 1 and ${policy.maximumCommanders}.`,
        undefined,
        "commanders",
        { actual: draft.commanders.length, maximum: policy.maximumCommanders },
      ),
    );
  }

  const validPair =
    draft.commanders.length === 2 &&
    isValidCommanderPairV2(draft.commanders[0], draft.commanders[1]);
  draft.commanders.forEach((card, index) => {
    const path = `commanders[${index}]`;
    if (card.quantity !== 1) {
      errors.push(
        makeIssue(
          policy,
          "error",
          "COMMANDER_QUANTITY_INVALID",
          `${card.name} must appear exactly once in the command zone.`,
          card,
          path,
          { actual: card.quantity, expected: 1 },
        ),
      );
    }
    const pairedBackground = validPair && isLegendaryBackgroundV2(card);
    if (!canBeCommanderV2(card) && !pairedBackground) {
      errors.push(
        makeIssue(
          policy,
          "error",
          "COMMANDER_NOT_ELIGIBLE",
          `${card.name} does not satisfy front-face Commander eligibility rules.`,
          card,
          path,
        ),
      );
    }
  });

  if (draft.commanders.length === 2 && !validPair) {
    errors.push(
      makeIssue(
        policy,
        "error",
        "INVALID_COMMANDER_PAIR",
        "The two commanders do not declare a compatible pairing rule.",
        undefined,
        "commanders",
      ),
    );
  }

  // 4. Singleton / bounded copy-limit checks (across command, main, and companion zones).
  const byOracleId = new Map<
    string,
    {
      card: ResolvedDeckCard;
      quantity: number;
      paths: string[];
      zones: Set<"command" | "main" | "companion">;
    }
  >();
  for (const { card, zone, path } of zoneEntries) {
    const qty = Number.isSafeInteger(card.quantity) && card.quantity > 0 ? card.quantity : 0;
    const existing = byOracleId.get(card.oracleId);
    if (existing) {
      existing.quantity += qty;
      existing.paths.push(path);
      existing.zones.add(zone);
    } else {
      byOracleId.set(card.oracleId, { card, quantity: qty, paths: [path], zones: new Set([zone]) });
    }
  }

  for (const entry of byOracleId.values()) {
    const { card, quantity, paths, zones } = entry;
    if (zones.has("command") && zones.has("main")) {
      errors.push(
        makeIssue(
          policy,
          "error",
          "COMMANDER_DUPLICATED_IN_MAINBOARD",
          `${card.name} appears in both the command zone and mainboard.`,
          card,
          paths[1] ?? paths[0],
          { quantity, paths },
        ),
      );
      continue;
    }
    const limit = copyLimitForCard(card);
    if (quantity > limit) {
      errors.push(
        makeIssue(
          policy,
          "error",
          Number.isFinite(limit) && limit > 1 ? "COPY_LIMIT_EXCEEDED" : "SINGLETON_VIOLATION",
          Number.isFinite(limit) && limit > 1
            ? `${card.name} appears ${quantity} times, exceeding its deck limit of ${limit}.`
            : `${card.name} appears ${quantity} times without a singleton exception.`,
          card,
          paths[0],
          { quantity, limit, paths },
        ),
      );
    }
  }

  // 5. Color identity checks (only when at least one commander is present to avoid noisy false cascades).
  const commanderIdentitySet = new Set(draft.commanders.flatMap((card) => card.colorIdentity));
  const commanderIdentity = WUBRG.filter((color) => commanderIdentitySet.has(color));
  if (draft.commanders.length > 0) {
    for (const { card, path } of zoneEntries) {
      const outside = card.colorIdentity.filter((color) => !commanderIdentitySet.has(color));
      if (outside.length > 0) {
        errors.push(
          makeIssue(
            policy,
            "error",
            "COLOR_IDENTITY_VIOLATION",
            `${card.name} contains colors outside the commander's color identity.`,
            card,
            path,
            { outsideColors: outside },
          ),
        );
      }
    }
  }

  // 6. Policy ban list + official Scryfall Commander legality checks + ConstructionEvidenceV3@1.
  const bannedIds = new Set(policy.bannedOracleIds);
  const exceptionsInput = options.allowedDevelopmentExceptions ?? [];
  const usedDevelopmentExceptions: z.infer<typeof constructionDevelopmentExceptionV3Schema>[] = [];
  const commanderLegalities: z.infer<typeof constructionLegalityRecordV3Schema>[] = [];
  const evaluatedMs = Date.parse(evaluatedAt);

  for (const { card, zone, path } of zoneEntries) {
    if (bannedIds.has(card.oracleId)) {
      errors.push(
        makeIssue(
          policy,
          "error",
          "BANNED_CARD",
          `${card.name} is banned by the active policy.`,
          card,
          path,
        ),
      );
    }

    const rawStatus = card.legalities?.commander;
    if (
      !rawStatus ||
      !(VALID_COMMANDER_LEGALITY_STATUSES as readonly string[]).includes(rawStatus)
    ) {
      fail(
        "COMMANDER_LEGALITY_DATA_INVALID",
        `Missing or unrecognized Commander legality for ${card.name}.`,
        policy.version,
        card.oracleId,
      );
    }
    const status = rawStatus as CommanderLegalityStatus;

    const matchedException =
      status === "not_legal"
        ? exceptionsInput.find(
            (ex) =>
              ex.oracleId === card.oracleId &&
              ex.name === card.name &&
              ex.zone === zone &&
              ex.quantity === card.quantity &&
              Number.isFinite(Date.parse(ex.releasedAt)) &&
              Date.parse(ex.releasedAt) > evaluatedMs,
          )
        : undefined;

    if (matchedException) {
      usedDevelopmentExceptions.push({
        oracleId: matchedException.oracleId,
        name: matchedException.name,
        zone: matchedException.zone,
        reason: matchedException.reason,
        releasedAt: matchedException.releasedAt,
      });
    } else if (status !== "legal") {
      errors.push(
        makeIssue(
          policy,
          "error",
          "CARD_NOT_COMMANDER_LEGAL",
          `${card.name} has Commander legality status "${status}" in the active card database.`,
          card,
          `${path}.legalities.commander`,
          {
            status,
            ...(options.cardDataVersion ? { cardDataVersion: options.cardDataVersion } : {}),
          },
        ),
      );
    }

    commanderLegalities.push({
      oracleId: card.oracleId,
      name: card.name,
      zone,
      quantity: card.quantity,
      status,
      locator: "legalities.commander",
      disposition:
        status === "legal"
          ? "legal"
          : matchedException
            ? "owner-authorized-development-exception"
            : "rejected",
    });
  }

  // 7. Companion-zone-only validation: cards with Companion in mainboard or command zone are NOT checked here.
  if (companions.length > 0) {
    if (companions.length > 1) {
      errors.push(
        makeIssue(
          policy,
          "error",
          "COMPANION_COUNT_INVALID",
          `At most 1 companion can be designated; found ${companions.length}.`,
          undefined,
          "companions",
          { actual: companions.length, maximum: 1 },
        ),
      );
    }
    companions.forEach((companion, index) => {
      const path = `companions[${index}]`;
      if (companion.quantity !== 1) {
        errors.push(
          makeIssue(
            policy,
            "error",
            "COMPANION_QUANTITY_INVALID",
            `${companion.name} must appear with quantity 1 in the companion zone.`,
            companion,
            path,
            { actual: companion.quantity, expected: 1 },
          ),
        );
      }
      if (!hasCompanionAbilityV2(companion)) {
        errors.push(
          makeIssue(
            policy,
            "error",
            "COMPANION_NOT_ELIGIBLE",
            `${companion.name} does not have a Companion ability and cannot be placed in the companion zone.`,
            companion,
            path,
          ),
        );
        return;
      }
      validateCompanionDeckbuildingRestriction(
        companion,
        startingDeck,
        policy,
        path,
        errors,
        warnings,
      );
    });
  }

  const validation: DeckValidationResult = {
    validForAnalysis: errors.length === 0,
    errors,
    warnings,
    policyVersion: policy.version,
  };

  const constructionEvidence = constructionEvidenceV3Schema.parse({
    schemaVersion: "ConstructionEvidenceV3@1",
    structuralPolicyVersion: policy.version,
    evaluatedAt,
    ...(options.cardDataVersion ? { cardDataVersion: options.cardDataVersion } : {}),
    deckSize,
    commanderCount: draft.commanders.length,
    companionCount: companions.length,
    commanderIdentity,
    commanderLegalities,
    developmentExceptions: usedDevelopmentExceptions,
  });

  return { validation, constructionEvidence };
}

/**
 * Upgraded I-03@1.5.0 validation returning DeckValidationResult@1 (backwards-compatible entry point).
 */
export function validateCommanderDeckV2(
  draft: ResolvedDeckDraft & { companions?: readonly ResolvedDeckCard[] },
  policy: CommanderPolicy,
  evaluatedAt: string,
  options?: CommanderValidationV2Options,
): DeckValidationResult {
  return validateCommanderDeckWithEvidenceV2(draft, policy, evaluatedAt, options).validation;
}
