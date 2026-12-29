import { z } from "zod";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import {
  evidenceRefSchema,
  type CardFactProfile,
  type NodeManifest,
} from "@/lib/workflow/contracts";
import type { ModelGenerateResponse, ModelProvider } from "@/lib/workflow/model-provider-contracts";
import type { RoleAwareBasicHandoff as BasicAnalysisHandoffV7 } from "../../01-basic-analysis/basic-v2";
import { getCurveDisplayCost } from "../../01-basic-analysis/mana-v2";

const abilityRefText = z.string().trim().min(1).max(3000);
export const abilityReferenceSchema = z.strictObject({
  oracleId: abilityRefText,
  definitionId: abilityRefText,
  pointer: z
    .string()
    .regex(
      /^\/(?:abilities|ruleProcedures)\/\d+(?:\/(?:instructions|queries|conditions|events|costs)\/\d+)?$/,
    ),
});
export type AbilityReference = z.infer<typeof abilityReferenceSchema>;
export const boundAbilityReferenceSchema = abilityReferenceSchema.extend({
  oracleEvidence: z.array(evidenceRefSchema),
});

export const S24_INITIAL_PLAN_V2_VERSION = "4.4.0" as const;
export const S24_DRAFT_PROMPT_VERSION = "s24-initial-plan-v2-draft@4.4.0" as const;

export const S24_INITIAL_PLAN_V2_SEMANTIC_MANIFEST: NodeManifest = {
  nodeId: "S-24",
  version: S24_INITIAL_PLAN_V2_VERSION,
  kind: "semantic",
  responsibility:
    "Generate candidate four-phase game plan, concrete win/engine paths with tight key-slot hints, and grounded mulligan/sequencing guidance via compact short-ref draft binding.",
  inputSchema: "BasicAnalysisHandoff@7",
  outputSchema: "InitialPlanCandidates@2",
  dependencies: ["M2-INPUT"],
  cachePolicy: "basic-v7-hash + prompt-version + model-snapshot + node-version",
  timeoutMs: 60_000,
  failurePolicy: "abort-workflow",
  owner: "initial-plan",
};

const text = z.string().trim().min(1).max(3000);
const zone = z.enum([
  "library",
  "hand",
  "battlefield",
  "graveyard",
  "exile",
  "command",
  "stack",
  "outside-game",
]);

const claim = z.strictObject({
  description: text,
  evidence: z.array(abilityReferenceSchema).min(1).max(32),
});
const phase = <T extends string>(value: T) => claim.extend({ phase: z.literal(value) });

export const mulliganGuideResponseSchema = z.strictObject({
  keepCriteria: z.array(text.max(450)).min(1).max(4),
  shipCriteria: z.array(text.max(450)).min(1).max(4),
  evidence: z.array(abilityReferenceSchema).min(1).max(16),
});

export const sequencingTipResponseSchema = z.strictObject({
  tip: text.max(500),
  evidence: z.array(abilityReferenceSchema).min(1).max(12),
});

export const initialPlanPathV2Schema = claim.extend({
  commanderDependence: z.enum(["required", "helps", "independent"]),
  requiredZones: z.array(zone).max(8),
  actions: z.array(text).min(1).max(12),
  interruptions: z.array(text).min(1).max(12),
  recovery: text,
  reviewQuestions: z.array(text).max(12).default([]),
  // Structured hints for Module 3 joint feasibility mapping (optional so LLM never fabricates fake numbers).
  targetTurnWindow: z
    .strictObject({
      earliestTurn: z.number().int().min(1).max(20),
      typicalTurn: z.number().int().min(1).max(20),
    })
    .refine((w) => w.earliestTurn <= w.typicalTurn, {
      message: "targetTurnWindow.earliestTurn must not exceed typicalTurn.",
    })
    .optional(),
  manaThreshold: z.number().int().min(0).max(30).optional(),
  mechanismTags: z.array(text).max(12).optional(),
  keySlotOracleIds: z.array(text).max(12).optional(),
});

export const initialPlanResponseV2Schema = z.strictObject({
  schemaVersion: z.literal("InitialPlanResponse@2"),
  phases: z.tuple([phase("opening"), phase("development"), phase("conversion"), phase("closing")]),
  paths: z.array(initialPlanPathV2Schema).min(1).max(8),
  mulliganGuide: mulliganGuideResponseSchema.optional(),
  sequencingTips: z.array(sequencingTipResponseSchema).max(4).optional(),
});

export type InitialPlanResponseV2 = z.infer<typeof initialPlanResponseV2Schema>;

const boundEvidenceArray = z
  .array(boundAbilityReferenceSchema.extend({ oracleEvidence: z.array(evidenceRefSchema) }))
  .min(1)
  .max(32);

const candidateBase = {
  claimId: z.string().regex(/^initial-plan-v2:[a-f0-9]{64}$/),
  evidence: boundEvidenceArray,
  status: z.literal("candidate"),
};

export const boundMulliganGuideSchema = z.strictObject({
  keepCriteria: z.array(text.max(450)).min(1).max(4),
  shipCriteria: z.array(text.max(450)).min(1).max(4),
  evidence: z
    .array(boundAbilityReferenceSchema.extend({ oracleEvidence: z.array(evidenceRefSchema) }))
    .min(1)
    .max(16),
});

export const boundSequencingTipSchema = z.strictObject({
  tip: text.max(500),
  evidence: z
    .array(boundAbilityReferenceSchema.extend({ oracleEvidence: z.array(evidenceRefSchema) }))
    .min(1)
    .max(12),
});

export const initialPlanCandidatesV2Schema = z.strictObject({
  schemaVersion: z.literal("InitialPlanCandidates@2"),
  phases: z.tuple([
    phase("opening").extend(candidateBase),
    phase("development").extend(candidateBase),
    phase("conversion").extend(candidateBase),
    phase("closing").extend(candidateBase),
  ]),
  paths: z.array(initialPlanPathV2Schema.extend(candidateBase)).min(1).max(8),
  mulliganGuide: boundMulliganGuideSchema.optional(),
  sequencingTips: z.array(boundSequencingTipSchema).max(4).optional(),
});

export type InitialPlanCandidatesV2 = z.infer<typeof initialPlanCandidatesV2Schema>;

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const SENTENCE_INITIAL_MTG_VERBS = new Set([
  "Reanimate",
  "Exhume",
  "Entomb",
  "Unearth",
  "Flicker",
  "Explore",
  "Cultivate",
  "Ponder",
  "Opt",
  "Silence",
  "Cycle",
  "Sacrifice",
  "Animate",
  "Clone",
  "Exile",
  "Evoke",
  "Flashback",
  "Dredge",
  "Delve",
  "Proliferate",
  "Populate",
  "Transmute",
  "Vindicate",
  "Rebound",
  "Retrace",
]);

/**
 * Single-word official MTG keyword actions/abilities that are also real card names.
 * When used as a mechanic modifier/noun (e.g. "Explore triggers", "Explore Engine",
 * "Explore-based", or in a Title Case heading like "Hakbal Merfolk Mass Explore Engine"),
 * they refer to the rules mechanic rather than the homonymous card (e.g. the sorcery Explore).
 */
const MTG_KEYWORD_MECHANIC_HOMONYMS = new Set([
  "Explore",
  "Unearth",
  "Cycle",
  "Sacrifice",
  "Exile",
  "Evoke",
  "Flashback",
  "Dredge",
  "Delve",
  "Proliferate",
  "Populate",
  "Transmute",
  "Rebound",
  "Retrace",
  "Cascade",
  "Storm",
  "Convoke",
  "Escape",
  "Madness",
  "Miracle",
  "Morph",
  "Mutate",
  "Ninjutsu",
  "Overload",
  "Persist",
  "Undying",
  "Foretell",
  "Suspend",
]);

const KEYWORD_MECHANIC_FOLLOWERS =
  /^\s+(?:trigger(?:s|ed|ing)?|engine(?:s)?|loop(?:s)?|abilit(?:y|ies)|mechanic(?:s)?|synerg(?:y|ies)|value|chain(?:s)?|effect(?:s)?|counter(?:s)?|payoff(?:s)?|mode(?:s)?|action(?:s)?|step(?:s)?|resolution(?:s)?|interaction(?:s)?|growth|scaling|snowball|filtering|selection|package|line|plan|proc(?:s)?)\b/i;

const EXPLICIT_CARD_PAIR_OR_CAST_BEFORE =
  /(?:\b(?:cast|casting|play|playing|resolve|resolving|copy|copying|tutor|find|fetch|with|via)\s+|[+&]\s*)$/i;
const EXPLICIT_CARD_PAIR_AFTER = /^\s*[+&]/;

const CARD_SUBJECT_FOLLOWERS =
  /^(?:\s+(?:returns?|puts?|targets?|brings?|costs?|is|are|can|may|lets?|allows?|gives?|draws?|destroys?|exiles?|counters?|tutors?|searches?|triggers?|copies?|enters?|leaves?|sacrifices?|creates?|generates?|produces?|enables?|wins?|combos?|loops?|and|or|into|from|with|for|to)\b|[,.;:)])/i;

function isTitleCaseHeadingLine(line: string): boolean {
  const trimmed = line.trim();
  if (trimmed.length === 0 || trimmed.length > 120) return false;
  if (/[.!?]/.test(trimmed)) return false;
  const words = trimmed.split(/[\s\-/]+/).filter((w) => /[A-Za-z]/.test(w));
  if (words.length < 2) return false;
  const longWords = words.filter((w) => w.replace(/[^A-Za-z]/g, "").length >= 4);
  if (longWords.length < 2) return false;
  const capitalized = longWords.filter((w) => /^[A-Z]/.test(w)).length;
  return capitalized / longWords.length >= 0.75;
}

function containsCardNameWithBoundary(body: string, rawName: string): boolean {
  const escaped = escapeRegExp(rawName);
  const rx = new RegExp(`(^|[^A-Za-z0-9'])(${escaped})(?=$|[^A-Za-z0-9'])`, "g");
  const isSentenceVerb = !rawName.includes(" ") && SENTENCE_INITIAL_MTG_VERBS.has(rawName);
  const isKeywordHomonym = !rawName.includes(" ") && MTG_KEYWORD_MECHANIC_HOMONYMS.has(rawName);
  for (const match of body.matchAll(rx)) {
    if (!isSentenceVerb && !isKeywordHomonym) return true;
    const idx = (match.index ?? 0) + (match[1]?.length ?? 0);
    const before = body.slice(0, idx);
    const after = body.slice(idx + rawName.length);

    if (isKeywordHomonym) {
      const explicitCardUsage =
        EXPLICIT_CARD_PAIR_OR_CAST_BEFORE.test(before) || EXPLICIT_CARD_PAIR_AFTER.test(after);
      if (!explicitCardUsage) {
        // Hyphenated or slashed mechanic compound: "Explore-based", "Explore/Counter"
        if (/[-/]$/.test(before) || /^[-/]/.test(after)) continue;
        // Mechanic noun phrase: "Explore triggers", "Explore engine", "Explore value"
        if (KEYWORD_MECHANIC_FOLLOWERS.test(after)) continue;
        // Title Case heading line: "Hakbal Merfolk Mass Explore"
        const lineStart = before.lastIndexOf("\n") + 1;
        const nextNl = body.indexOf("\n", idx + rawName.length);
        const line = body.slice(lineStart, nextNl === -1 ? body.length : nextNl);
        if (isTitleCaseHeadingLine(line)) continue;
      }
      if (!isSentenceVerb) return true;
    }

    const atSentenceStart = /(?:^|[\n.!?]\s*)$/.test(before);
    // Mid-sentence capitalized word (e.g. "Cast Reanimate", "and Reanimate returns") always counts as card name.
    // Sentence-initial verb followed by a predicate/punctuation (e.g. "Reanimate returns it", "Reanimate,") also counts.
    if (!atSentenceStart || CARD_SUBJECT_FOLLOWERS.test(after)) {
      return true;
    }
  }
  return false;
}

function maskCardNameWithBoundary(body: string, rawName: string): string {
  const escaped = escapeRegExp(rawName);
  const rx = new RegExp(`(^|[^A-Za-z0-9'])${escaped}(?=$|[^A-Za-z0-9'])`, "g");
  return body.replace(rx, "$1\u0000");
}

/**
 * Word-boundary, longest-name-first, and multi-face aware named-card evidence check:
 * - Prevents substring false positives (e.g. "Optimal" falsely matching a card named "Opt").
 * - Masks longer matched card names before checking shorter names so citing "Omo, Queen of Vesuva"
 *   does not falsely flag "Vesuva" (and citing "Sink into Stupor" does not flag "Stupor"),
 *   while still flagging standalone uncited occurrences of the shorter card name.
 * - Catches uncited front-face names of MDFC/DFC/Split/Adventure cards (e.g. "Sink into Stupor")
 *   when unambiguous in the deck.
 */
export function findMissingNamedEvidenceV2(
  cards: ReadonlyArray<Pick<CardFactProfile, "oracleId" | "name" | "faces">>,
  statements: readonly string[],
  cited: readonly string[],
): string[] {
  const citedIds = new Set(cited);
  const normalize = (value: string) => value.replaceAll("’", "'");
  let maskedBody = normalize(statements.join("\n"));

  const frontFaceCounts = new Map<string, number>();
  for (const card of cards) {
    const frontName = card.faces[0]?.name;
    if (frontName && frontName !== card.name) {
      const key = normalize(frontName);
      frontFaceCounts.set(key, (frontFaceCounts.get(key) ?? 0) + 1);
    }
  }

  const candidates: Array<{ token: string; oracleId: string; cardName: string }> = [];
  for (const card of cards) {
    const fullName = normalize(card.name);
    candidates.push({ token: fullName, oracleId: card.oracleId, cardName: card.name });
    const frontName = card.faces[0]?.name ? normalize(card.faces[0].name) : null;
    if (
      frontName &&
      frontName !== fullName &&
      frontName.length >= 4 &&
      frontFaceCounts.get(frontName) === 1
    ) {
      candidates.push({ token: frontName, oracleId: card.oracleId, cardName: card.name });
    }
  }

  candidates.sort((a, b) => b.token.length - a.token.length || a.token.localeCompare(b.token));

  const missingOracleIds = new Set<string>();
  for (const candidate of candidates) {
    if (!containsCardNameWithBoundary(maskedBody, candidate.token)) continue;
    if (!citedIds.has(candidate.oracleId)) {
      missingOracleIds.add(candidate.oracleId);
    }
    maskedBody = maskCardNameWithBoundary(maskedBody, candidate.token);
  }

  return cards.filter((card) => missingOracleIds.has(card.oracleId)).map((card) => card.name);
}

function resolveProfilePointer(
  profile: unknown,
  pointer: string,
): Record<string, unknown> | undefined {
  const resolved = pointer
    .split("/")
    .slice(1)
    .reduce<unknown>(
      (value, key) =>
        value !== null && typeof value === "object" && Object.hasOwn(value, key)
          ? (value as Record<string, unknown>)[key]
          : undefined,
      profile,
    );
  return resolved !== null && typeof resolved === "object"
    ? (resolved as Record<string, unknown>)
    : undefined;
}

/**
 * Build S-24@4.3.0 compact input (InitialPlanInput@4):
 * - Preserves the full structural deckSummary header (roles, curve, pip demand/supply,
 *   commander on-curve readiness, land drops, continuous grants) and manaProducers.
 * - Co-locates compact citable ability/procedure indexes directly onto each card entry
 *   (omitting the raw S-20 AST profile and redundant top-level capability/role tables).
 * - Compacts staticSearchPools to card names + sample targets.
 */
export function projectInitialPlanInputV2(basic: BasicAnalysisHandoffV7) {
  const nonlandCurve: Record<string, number> = {
    "0": 0,
    "1": 0,
    "2": 0,
    "3": 0,
    "4": 0,
    "5": 0,
    "6": 0,
    "7+": 0,
  };
  const cardTypeCounts: Record<string, number> = {};
  let mainboardCreatures = 0;
  let nonlandCount = 0;
  let nonlandMvSum = 0;
  for (const card of basic.cardFacts) {
    const frontTypes = card.faces[0]?.cardTypes ?? [];
    for (const ct of frontTypes) {
      if (
        [
          "Creature",
          "Instant",
          "Sorcery",
          "Artifact",
          "Enchantment",
          "Planeswalker",
          "Battle",
          "Land",
        ].includes(ct)
      ) {
        cardTypeCounts[ct] = (cardTypeCounts[ct] ?? 0) + card.quantity;
      }
    }
    if (card.zone === "main" && frontTypes.includes("Creature")) {
      mainboardCreatures += card.quantity;
    }
    // Moxfield convention: Artifact Lands count as Lands and are excluded from the nonland spell curve.
    const isLand = frontTypes.includes("Land");
    if (isLand) continue;
    // CR 709.3a castable curve MV (cheapest from-hand door for Split/Room cards), while preserving CR 709.4 `manaValue` on each card entry.
    const castMv = getCurveDisplayCost(card).manaValue;
    const mv = Math.max(0, Math.round(castMv));
    const bucket = mv >= 7 ? "7+" : String(mv);
    nonlandCurve[bucket] = (nonlandCurve[bucket] ?? 0) + card.quantity;
    nonlandCount += card.quantity;
    nonlandMvSum += castMv * card.quantity;
  }
  const averageNonlandManaValue =
    nonlandCount > 0 ? Math.round((nonlandMvSum / nonlandCount) * 100) / 100 : 0;

  const commanderOnCurve = basic.manaAnalysis.cards
    .filter((c) => c.zone === "command")
    .map(({ oracleId, name, targetTurn, producerAwareOnCurve }) => ({
      oracleId,
      name,
      targetTurn,
      producerAwareOnCurve,
    }));

  const nameByOracle = new Map(basic.cardFacts.map((c) => [c.oracleId, c.name]));
  const capByOracle = new Map(basic.intrinsicCapabilities.cards.map((c) => [c.oracleId, c]));

  const fineRolesByOracle = new Map<string, string[]>();
  for (const fr of basic.capabilityFeatures.fineRoles ?? []) {
    const arr = fineRolesByOracle.get(fr.oracleId) ?? [];
    const tag = `${fr.majorCategory}:${fr.fineRole}`;
    if (!arr.includes(tag)) arr.push(tag);
    fineRolesByOracle.set(fr.oracleId, arr);
  }

  const rolesByOracle = new Map<string, string[]>();
  for (const role of basic.capabilityFeatures.roles) {
    const arr = rolesByOracle.get(role.oracleId) ?? [];
    const tag = `${role.role}${role.subRole ? `/${role.subRole}` : ""}${role.repeatable ? ":rep" : ""}`;
    if (!arr.includes(tag)) arr.push(tag);
    rolesByOracle.set(role.oracleId, arr);
  }

  return {
    schemaVersion: "InitialPlanInput@4" as const,
    snapshotHash: basic.snapshot.contentHash,
    deck: basic.snapshot.name,
    commanders: basic.snapshot.commanders.map(({ oracleId, name }) => ({ oracleId, name })),
    deckSummary: {
      cardTypeCounts: { ...cardTypeCounts, mainboardCreatures },
      roleTotals: basic.capabilityFeatures.roleTotals,
      ...(basic.capabilityFeatures.majorCategoryTotals
        ? { majorCategoryTotals: basic.capabilityFeatures.majorCategoryTotals }
        : {}),
      ...(basic.capabilityFeatures.fineRoleTotals
        ? { fineRoleTotals: basic.capabilityFeatures.fineRoleTotals }
        : {}),
      nonlandCurve,
      averageNonlandManaValue,
      manaQuantities: basic.manaAnalysis.quantities,
      ...(basic.manaAnalysis.openingManaProfile
        ? { openingManaProfile: basic.manaAnalysis.openingManaProfile }
        : {}),
      ...(basic.manaAnalysis.manaValueProfile
        ? { manaValueProfile: basic.manaAnalysis.manaValueProfile }
        : {}),
      pipDemand: basic.manaAnalysis.pipDemand,
      landSources: basic.manaAnalysis.landSources,
      producerSources: basic.manaAnalysis.producerSources,
      commanderOnCurve,
      landDrops: basic.manaAnalysis.landDrops,
      battlefieldLandGrants: basic.staticCharacteristics.battlefieldContinuousGrants.map((g) => ({
        sourceOracleId: g.sourceOracleId,
        effectKind: g.effectKind,
        grantedSubtypes: g.grantedSubtypes,
      })),
    },
    cards: basic.cardFacts.map((card) => {
      const { oracleId, name, zone: cardZone, quantity, manaValue, faces } = card;
      const isLand = faces[0]?.cardTypes.includes("Land") ?? false;
      const castableManaValue = isLand ? 0 : getCurveDisplayCost(card).manaValue;
      const fineRoles = fineRolesByOracle.get(oracleId);
      const roles = rolesByOracle.get(oracleId);
      const cap = capByOracle.get(oracleId);

      const abilities = (cap?.abilities ?? []).map((entry) => {
        const node = resolveProfilePointer(cap?.profile, entry.pointer);
        const origin = node?.origin as { faceIndex?: number; lineIndexes?: number[] } | undefined;
        const scope = node?.functionScope as { zones?: string[] } | undefined;
        const nonDefaultZones =
          Array.isArray(scope?.zones) &&
          !(scope.zones.length === 1 && scope.zones[0] === "battlefield")
            ? scope.zones
            : undefined;
        const timing =
          typeof node?.activationTiming === "string" ? node.activationTiming : undefined;
        const limit = node?.limit !== undefined && node?.limit !== null ? node.limit : undefined;
        return {
          definitionId: entry.definitionId,
          pointer: entry.pointer,
          ...(typeof node?.kind === "string" ? { kind: node.kind } : {}),
          ...(typeof origin?.faceIndex === "number" ? { faceIndex: origin.faceIndex } : {}),
          ...(Array.isArray(origin?.lineIndexes) ? { lineIndexes: origin.lineIndexes } : {}),
          ...(nonDefaultZones ? { zones: nonDefaultZones } : {}),
          ...(timing ? { timing } : {}),
          ...(limit !== undefined ? { limit } : {}),
        };
      });

      const ruleProcedures = (cap?.ruleProcedures ?? []).map((entry) => {
        const node = resolveProfilePointer(cap?.profile, entry.pointer);
        const origin = node?.origin as { faceIndex?: number; lineIndexes?: number[] } | undefined;
        return {
          definitionId: entry.definitionId,
          pointer: entry.pointer,
          ...(typeof node?.kind === "string" ? { kind: node.kind } : {}),
          ...(typeof origin?.faceIndex === "number" ? { faceIndex: origin.faceIndex } : {}),
          ...(Array.isArray(origin?.lineIndexes) ? { lineIndexes: origin.lineIndexes } : {}),
          ...(typeof node?.statement === "string" ? { statement: node.statement } : {}),
        };
      });

      const unmodeledLines = Array.isArray(
        (cap?.profile as { unmodeledLines?: unknown[] } | undefined)?.unmodeledLines,
      )
        ? (cap?.profile as { unmodeledLines: unknown[] }).unmodeledLines
        : [];

      return {
        oracleId,
        name,
        zone: cardZone,
        quantity,
        manaValue,
        ...(castableManaValue !== manaValue ? { castableManaValue } : {}),
        ...(fineRoles && fineRoles.length > 0 ? { fineRoles } : {}),
        ...(roles && roles.length > 0 ? { roles } : {}),
        faces: faces.map(({ faceIndex, typeLine, manaCost, oracleText }) => ({
          faceIndex,
          typeLine,
          manaCost,
          oracleText,
        })),
        abilities,
        ...(ruleProcedures.length > 0 ? { ruleProcedures } : {}),
        ...(unmodeledLines.length > 0 ? { unmodeledLines } : {}),
      };
    }),
    manaProducers: basic.capabilityFeatures.manaProducers,
    searchPools: basic.staticSearchPools.map((sp) => ({
      oracleId: sp.oracleId,
      name: nameByOracle.get(sp.oracleId) ?? sp.oracleId,
      zone: sp.zone,
      qualifier: sp.qualifier,
      status: sp.status,
      count: sp.count,
      sampleTargets: (sp.candidateOracleIds ?? [])
        .slice(0, 8)
        .map((id) => nameByOracle.get(id) ?? id),
    })),
  };
}

function resolveReferenceFromV7(basic: BasicAnalysisHandoffV7, reference: AbilityReference) {
  const card = basic.intrinsicCapabilities.cards.find((c) => c.oracleId === reference.oracleId);
  const facts = basic.cardFacts.find((f) => f.oracleId === reference.oracleId);
  const definition = [...(card?.abilities ?? []), ...(card?.ruleProcedures ?? [])].find(
    (entry) => entry.definitionId === reference.definitionId,
  );
  if (
    !card ||
    !facts ||
    !definition ||
    (reference.pointer !== definition.pointer &&
      !reference.pointer.startsWith(`${definition.pointer}/`))
  ) {
    throw new Error(`Foreign plan evidence: ${reference.oracleId}/${reference.definitionId}.`);
  }
  const resolve = (pointer: string) =>
    pointer
      .split("/")
      .slice(1)
      .reduce<unknown>(
        (value, key) =>
          value !== null && typeof value === "object" && Object.hasOwn(value, key)
            ? (value as Record<string, unknown>)[key]
            : undefined,
        card.profile,
      );
  const origin = z
    .object({
      faceIndex: z.number().int().nonnegative(),
      lineIndexes: z.array(z.number().int().nonnegative()),
    })
    .parse((resolve(definition.pointer) as { origin: unknown }).origin);
  if (resolve(reference.pointer) === undefined)
    throw new Error(`Unknown plan evidence pointer: ${reference.pointer}.`);
  const lines = facts.faces.find((face) => face.faceIndex === origin.faceIndex)?.abilityLines ?? [];
  const uniqueLineIndexes = [...new Set(origin.lineIndexes)];
  const oracleEvidence = uniqueLineIndexes.map((index) => {
    const line = lines.find((l) => l.lineIndex === index);
    if (!line)
      throw new Error(`Missing Oracle evidence for ${reference.oracleId} at line ${index}.`);
    return line.evidence;
  });
  return { ...reference, oracleEvidence };
}

export function assembleInitialPlanV2(
  basic: BasicAnalysisHandoffV7,
  raw: unknown,
): InitialPlanCandidatesV2 {
  const response = initialPlanResponseV2Schema.parse(raw);
  const nonbasicCards = basic.cardFacts.filter(
    (card) => !card.faces[0].supertypes.includes("Basic"),
  );
  const commanders = new Set(basic.snapshot.commanders.map((card) => card.oracleId));
  const validOracleIds = new Set(basic.cardFacts.map((f) => f.oracleId));

  const bind = <T extends z.infer<typeof claim>>(entry: T, details: string[]) => {
    if (new Set(entry.evidence.map((ref) => hash(ref))).size !== entry.evidence.length) {
      throw new Error("Duplicate plan evidence.");
    }
    const missing = findMissingNamedEvidenceV2(
      nonbasicCards,
      [entry.description, ...details],
      entry.evidence.map((ref) => ref.oracleId),
    );
    if (missing.length) {
      throw new Error(
        `Named plan cards lack evidence on their own candidate: ${missing.join(", ")}.`,
      );
    }
    return {
      ...entry,
      claimId: `initial-plan-v2:${hash({ snapshotHash: basic.snapshot.contentHash, entry })}`,
      evidence: entry.evidence.map((ref) => resolveReferenceFromV7(basic, ref)),
      status: "candidate" as const,
    };
  };

  for (const path of response.paths) {
    if (
      path.commanderDependence === "required" &&
      !path.evidence.some((ref) => commanders.has(ref.oracleId))
    ) {
      throw new Error("A commander-required plan path requires actual commander evidence.");
    }
    if (new Set(path.requiredZones).size !== path.requiredZones.length) {
      throw new Error("Duplicate requiredZones in plan path.");
    }
    if (path.mechanismTags && new Set(path.mechanismTags).size !== path.mechanismTags.length) {
      throw new Error("Duplicate mechanismTags in plan path.");
    }
    if (path.keySlotOracleIds) {
      if (new Set(path.keySlotOracleIds).size !== path.keySlotOracleIds.length) {
        throw new Error("Duplicate keySlotOracleIds in plan path.");
      }
      if (path.keySlotOracleIds.some((id) => !validOracleIds.has(id))) {
        throw new Error("keySlotOracleIds references an Oracle outside the deck.");
      }
    }
  }

  const bindGuidanceEvidence = (evidence: readonly AbilityReference[], label: string) => {
    if (new Set(evidence.map((ref) => hash(ref))).size !== evidence.length) {
      throw new Error(`Duplicate plan evidence in ${label}.`);
    }
    return evidence.map((ref) => resolveReferenceFromV7(basic, ref));
  };

  // Enforce strict per-card-mention evidence on core plan statements (description + actions);
  // peripheral tactical notes (interruptions / recovery / reviewQuestions / mulliganGuide / sequencingTips)
  // still require valid deck ability references without aborting when a real deck card is mentioned in passing.
  const boundPaths = response.paths.map((entry) => bind(entry, [...entry.actions]));
  if (new Set(boundPaths.map((p) => p.claimId)).size !== boundPaths.length) {
    throw new Error("Duplicate plan path claimId detected.");
  }

  const boundMulliganGuide = response.mulliganGuide
    ? {
        keepCriteria: response.mulliganGuide.keepCriteria,
        shipCriteria: response.mulliganGuide.shipCriteria,
        evidence: bindGuidanceEvidence(response.mulliganGuide.evidence, "mulliganGuide"),
      }
    : undefined;

  const boundSequencingTips =
    response.sequencingTips && response.sequencingTips.length > 0
      ? response.sequencingTips.map((item, idx) => ({
          tip: item.tip,
          evidence: bindGuidanceEvidence(item.evidence, `sequencingTips[${idx}]`),
        }))
      : undefined;

  return initialPlanCandidatesV2Schema.parse({
    schemaVersion: "InitialPlanCandidates@2",
    phases: response.phases.map((entry) => bind(entry, [])),
    paths: boundPaths,
    ...(boundMulliganGuide ? { mulliganGuide: boundMulliganGuide } : {}),
    ...(boundSequencingTips ? { sequencingTips: boundSequencingTips } : {}),
  });
}

export const generalInitialPlanPromptV2 = [
  "Analyze only this exact Commander deck, its deckSummary, and each card's faces, roles, and audited abilities/ruleProcedures. Produce candidate lines, not a final strength score, Bracket, or verified combo.",
  "Describe opening, development, conversion and closing in order, then concrete paths, prerequisites, interruptions, recovery and optional focused questions for review.",
  "Distinguish casting, entering, triggered abilities, repeatable engines vs one-shot effects, and alternate costs or conditional access.",
  "Where clearly evidenced by mana quantities and curve, optionally attach targetTurnWindow, manaThreshold, mechanismTags, and keySlotOracleIds (ONLY 1-3 truly irreplaceable engine/payoff pieces required for that path) on paths; omit them if ungrounded rather than guessing.",
  "When commanderDependence is required or helps, cite an actual commander ability in that same path.",
  "Every statement must cite at least one exact oracleId, definitionId and pointer from cards[].abilities or cards[].ruleProcedures. Every named nonbasic card in any phase, path, mulliganGuide, or sequencingTips field must have its own evidence entry in that same section.",
  "Use concise English. Return only JSON conforming to InitialPlanResponse@2.",
].join("\n");

const shortCardRef = z.string().regex(/^C[1-9]\d*$/);
const shortAbilityRef = z.string().regex(/^C[1-9]\d*\.(?:a|r)\d+$/);
const shortDraftEvidenceRef = z.string().regex(/^C[1-9]\d*(?:\.(?:a|r)\d+)?$/);

const draftClaim = z.strictObject({
  description: text,
  evidenceRefs: z.array(shortDraftEvidenceRef).min(1).max(32),
});
const draftPhase = <T extends string>(value: T) => draftClaim.extend({ phase: z.literal(value) });

export const s24DraftMulliganGuideSchema = z.strictObject({
  keepCriteria: z.array(text.max(450)).min(1).max(4),
  shipCriteria: z.array(text.max(450)).min(1).max(4),
  evidenceRefs: z.array(shortDraftEvidenceRef).min(1).max(16),
});

export const s24DraftSequencingTipSchema = z.strictObject({
  tip: text.max(500),
  evidenceRefs: z.array(shortDraftEvidenceRef).min(1).max(12),
});

export const s24DraftPathSchema = draftClaim.extend({
  commanderDependence: z.enum(["required", "helps", "independent"]),
  requiredZones: z.array(zone).max(8),
  actions: z.array(text).min(1).max(12),
  interruptions: z.array(text).min(1).max(12),
  recovery: text,
  reviewQuestions: z.array(text).max(12).default([]),
  targetTurnWindow: z
    .strictObject({
      earliestTurn: z.number().int().min(1).max(20),
      typicalTurn: z.number().int().min(1).max(20),
    })
    .refine((w) => w.earliestTurn <= w.typicalTurn, {
      message: "targetTurnWindow.earliestTurn must not exceed typicalTurn.",
    })
    .optional(),
  manaThreshold: z.number().int().min(0).max(30).optional(),
  mechanismTags: z.array(text).max(12).optional(),
  keySlotCardRefs: z.array(shortCardRef).max(12).optional(),
});

export const s24DraftResponseSchema = z.strictObject({
  schemaVersion: z.literal("S24DraftResponse@1"),
  phases: z.tuple([
    draftPhase("opening"),
    draftPhase("development"),
    draftPhase("conversion"),
    draftPhase("closing"),
  ]),
  paths: z.array(s24DraftPathSchema).min(1).max(8),
  mulliganGuide: s24DraftMulliganGuideSchema.optional(),
  sequencingTips: z.array(s24DraftSequencingTipSchema).max(4).optional(),
});
export type S24DraftResponse = z.infer<typeof s24DraftResponseSchema>;

/**
 * Schema for direct provider-api model output: omits mechanical `schemaVersion`
 * so the caller supplies it deterministically and tightens `keySlotCardRefs` to max 4.
 */
export const s24ModelDraftV2Schema = z.strictObject({
  phases: z.tuple([
    draftPhase("opening"),
    draftPhase("development"),
    draftPhase("conversion"),
    draftPhase("closing"),
  ]),
  paths: z
    .array(
      s24DraftPathSchema.extend({
        reviewQuestions: z.array(text).max(4).default([]),
        keySlotCardRefs: z.array(shortCardRef).max(4).optional(),
      }),
    )
    .min(1)
    .max(8),
  mulliganGuide: s24DraftMulliganGuideSchema,
  sequencingTips: z.array(s24DraftSequencingTipSchema).min(1).max(4),
});
export type S24ModelDraftV2 = z.infer<typeof s24ModelDraftV2Schema>;

export const s24RefMapSchema = z.strictObject({
  schemaVersion: z.literal("S24RefMap@1"),
  snapshotHash: z.string().regex(/^[a-f0-9]{64}$/),
  cardRefToOracleId: z.record(shortCardRef, z.string().min(1)),
  abilityRefToTarget: z.record(shortAbilityRef, abilityReferenceSchema),
});
export type S24RefMap = z.infer<typeof s24RefMapSchema>;

export const S24_DRAFT_OUTPUT_SCHEMA_HINT = {
  schemaVersion: "S24DraftResponse@1",
  phases: [
    {
      phase: "opening | development | conversion | closing (exact 4-tuple in order)",
      description: "2-3 crisp English sentences; name 3-6 defining cards",
      evidenceRefs: [
        "C1.a0",
        "C12.a1 (emit LAST: include >=1 ref for EVERY nonbasic card named in description)",
      ],
    },
  ],
  paths: [
    {
      description: "concise path summary",
      commanderDependence: "required | helps | independent",
      requiredZones: [
        "library | hand | battlefield | graveyard | exile | command | stack | outside-game (unique)",
      ],
      actions: ["2-4 concise concrete steps"],
      interruptions: [
        "2-3 key disruption points (use generic terms like 'board wipe' unless citing a deck card)",
      ],
      recovery: "1-2 sentences on rebuild/backup",
      reviewQuestions: [
        "0-2 genuine rules/feasibility questions for consistency review (use [] if none)",
      ],
      targetTurnWindow: { earliestTurn: 4, typicalTurn: 7 },
      manaThreshold: 6,
      mechanismTags: ["unique-short-tags"],
      keySlotCardRefs: [
        "C1",
        "C25 (ONLY 1-3 truly irreplaceable engine/payoff cards for this path)",
      ],
      evidenceRefs: [
        "C1.a0",
        "C25.a0 (emit LAST: MUST include >=1 ref for EVERY nonbasic card named in description/actions/interruptions/recovery/reviewQuestions, AND a commander ref whenever commanderDependence is required or helps)",
      ],
    },
  ],
  mulliganGuide: {
    keepCriteria: ["2-3 concrete keepable opening-hand patterns for this deck"],
    shipCriteria: ["2-3 concrete trap hands to mulligan even with 3+ lands"],
    evidenceRefs: [
      "C1.a0",
      "C5.a0 (emit LAST: include >=1 ref for EVERY nonbasic card named above)",
    ],
  },
  sequencingTips: [
    {
      tip: "1-2 sentences on a critical play-order / timing / resource-sequencing decision",
      evidenceRefs: [
        "C1.a0",
        "C14.a0 (emit LAST: include >=1 ref for EVERY nonbasic card named in tip)",
      ],
    },
  ],
} as const;

export const generalInitialPlanDraftPromptV2 = [
  "Analyze only this exact Commander deck, its deckSummary, and each card's faces, roles, and audited abilities/ruleProcedures. Produce candidate lines, not a final strength score, Bracket, or verified combo.",
  "Describe opening, development, conversion, and closing in order, then 3-5 concrete paths covering all genuine win lines, engines, and backup lines without redundant filler.",
  "Prioritize the deck's strongest verified engines and synergies (including commander payoffs that exploit unusually high-MV spells, topdeck manipulation, or infinite-mana/blink command-zone win outlets) over slow secondary backup abilities.",
  "Be crisp and high-signal: focus each phase/path on its 4-8 defining cards (avoid enumerating 20+ peripheral cards in prose). Distinguish casting, entering, triggered abilities, repeatable engines vs one-shot effects, and alternate costs or conditional access.",
  "CRITICAL FOR keySlotCardRefs: List ONLY 1-3 truly irreplaceable engine/combo/payoff cards required for that path to function (NEVER pack generic ramp, removal, or optional support cards into keySlotCardRefs — downstream feasibility computes joint acquisition probability directly from these slots).",
  "Where clearly evidenced by mana quantities and curve, optionally attach targetTurnWindow, manaThreshold, and mechanismTags on paths; omit them if ungrounded.",
  "For reviewQuestions, ask 0-3 genuinely uncertain rules or cross-card feasibility questions that need downstream consistency review; pass [] instead of generic filler.",
  "Include a concise mulliganGuide (2-3 concrete keepCriteria and 2-3 shipCriteria) and 2-4 high-impact sequencingTips tailored to this exact deck.",
  "When commanderDependence is required or helps, cite an actual commander ability ref in that same path's evidenceRefs.",
  'STRICT CITATION RULE: Put short refs (e.g. "C12.a0", "C12.r0", "C1") ONLY inside evidenceRefs / keySlotCardRefs arrays — in ALL prose text fields, ALWAYS write exact English card names and NEVER write raw refs like "C12" or "(C12)". Every named nonbasic card in ANY phase, path (including actions, interruptions, recovery, reviewQuestions), mulliganGuide, or sequencingTips text MUST have at least one of its refs in THAT SAME item\'s evidenceRefs (no duplicate refs). Example: if recovery mentions "Swords to Plowshares", do NOT name it unless it is in the deck AND its ref is in that same path\'s evidenceRefs; otherwise write "exile spot removal".',
  "Return valid JSON (no extra keys, no markdown fences) strictly conforming to the required output schema.",
].join("\n");

function formatCompactAbilityDescriptor(entry: {
  ref: string;
  kind?: string;
  faceIndex?: number;
  lineIndexes?: number[];
  zones?: string[];
  timing?: string;
  limit?: unknown;
  statement?: string;
}): { r: string; d: string } {
  const parts: string[] = [];
  if (entry.kind) parts.push(entry.kind);
  if (typeof entry.faceIndex === "number" && entry.faceIndex > 0) parts.push(`F${entry.faceIndex}`);
  if (Array.isArray(entry.lineIndexes) && entry.lineIndexes.length > 0)
    parts.push(`L${entry.lineIndexes.join(",")}`);
  if (entry.zones && entry.zones.length > 0) parts.push(`z=${entry.zones.join("/")}`);
  if (entry.timing && entry.timing !== "mana-ability-windows") parts.push(`t=${entry.timing}`);
  if (entry.limit && typeof entry.limit === "object") {
    const lim = entry.limit as { kind?: string; count?: number };
    if (lim.kind && lim.kind !== "none-stated") {
      parts.push(`lim=${lim.kind}${typeof lim.count === "number" ? `:${lim.count}` : ""}`);
    }
  }
  const desc = entry.statement ? `${parts.join(" ")}: ${entry.statement}` : parts.join(" ");
  return { r: entry.ref, d: desc || "ability" };
}

function isPureManaNonbasicLand(
  card: ReturnType<typeof projectInitialPlanInputV2>["cards"][number],
  fact: CardFactProfile,
): boolean {
  if (fact.zone === "command") return false;
  if (fact.faces.length !== 1) return false;
  const front = fact.faces[0];
  if (!front.cardTypes.includes("Land") || front.supertypes.includes("Basic")) return false;
  if (front.cardTypes.some((t) => t !== "Land")) return false;
  const nonManaRoles = (card.roles ?? []).filter((r) => !r.startsWith("mana-acceleration"));
  if (nonManaRoles.length > 0) return false;
  const nonManaFineRoles = (card.fineRoles ?? []).filter(
    (r) => !r.startsWith("mana-acceleration:"),
  );
  if (nonManaFineRoles.length > 0) return false;
  const textLen = (front.oracleText ?? "").length;
  if (textLen > 160) return false;
  // Exclude utility/triggered/non-mana lands cleanly.
  if (
    /(?:draw|create|destroy|exile|sacrifice a|damage|counter|copy|graveyard|library|token|return|mill|scry|surveil|proliferate|tutor|win the game|no maximum hand size|combat|attack|block)/i.test(
      front.oracleText ?? "",
    )
  ) {
    // Allow simple basic-land fetchlands (search library for a basic/land type) to remain in full cards so fetch synergies stay explicit.
    return false;
  }
  return true;
}

/**
 * Build S-24@4.3.0 short-reference draft input (`InitialPlanDraftInput@1`) plus an external
 * deterministic `S24RefMap@1`. Preserved for backwards compatibility with v4.3.0 callers/tests.
 */
export function projectInitialPlanDraftInputV2(basic: BasicAnalysisHandoffV7) {
  const full = projectInitialPlanInputV2(basic);
  const cardRefByOracle = new Map<string, string>();
  const cardRefToOracleId: Record<string, string> = {};
  const abilityRefToTarget: Record<string, AbilityReference> = {};

  basic.cardFacts.forEach((card, index) => {
    const cardRef = `C${index + 1}`;
    cardRefByOracle.set(card.oracleId, cardRef);
    cardRefToOracleId[cardRef] = card.oracleId;
  });

  const requireCardRef = (oracleId: string) => {
    const ref = cardRefByOracle.get(oracleId);
    if (!ref) throw new Error(`Missing cardRef mapping for oracleId: ${oracleId}.`);
    return ref;
  };

  const draftCards = full.cards.map((card) => {
    const cardRef = requireCardRef(card.oracleId);
    const abilities = card.abilities.map((entry, idx) => {
      const ref = `${cardRef}.a${idx}`;
      abilityRefToTarget[ref] = {
        oracleId: card.oracleId,
        definitionId: entry.definitionId,
        pointer: entry.pointer,
      };
      const { definitionId: _d, pointer: _p, ...rest } = entry;
      return { ref, ...rest };
    });
    const ruleProcedures = (card.ruleProcedures ?? []).map((entry, idx) => {
      const ref = `${cardRef}.r${idx}`;
      abilityRefToTarget[ref] = {
        oracleId: card.oracleId,
        definitionId: entry.definitionId,
        pointer: entry.pointer,
      };
      const { definitionId: _d, pointer: _p, ...rest } = entry;
      return { ref, ...rest };
    });
    const { oracleId: _o, ruleProcedures: _rp, ...cardRest } = card;
    return {
      cardRef,
      ...cardRest,
      abilities,
      ...(ruleProcedures.length > 0 ? { ruleProcedures } : {}),
    };
  });

  const draftInput = {
    schemaVersion: "InitialPlanDraftInput@1" as const,
    snapshotHash: full.snapshotHash,
    deck: full.deck,
    commanders: full.commanders.map(({ oracleId, name }) => ({
      cardRef: requireCardRef(oracleId),
      name,
    })),
    deckSummary: {
      ...full.deckSummary,
      commanderOnCurve: full.deckSummary.commanderOnCurve.map(({ oracleId, ...rest }) => ({
        cardRef: requireCardRef(oracleId),
        ...rest,
      })),
      battlefieldLandGrants: full.deckSummary.battlefieldLandGrants.map(
        ({ sourceOracleId, ...rest }) => ({
          sourceCardRef: requireCardRef(sourceOracleId),
          ...rest,
        }),
      ),
    },
    cards: draftCards,
    manaProducers: full.manaProducers.map(({ oracleId, ...rest }) => ({
      cardRef: requireCardRef(oracleId),
      ...rest,
    })),
    searchPools: full.searchPools.map(({ oracleId, ...rest }) => ({
      cardRef: requireCardRef(oracleId),
      ...rest,
    })),
  };

  const refMap: S24RefMap = s24RefMapSchema.parse({
    schemaVersion: "S24RefMap@1",
    snapshotHash: basic.snapshot.contentHash,
    cardRefToOracleId,
    abilityRefToTarget,
  });

  return {
    draftInput,
    refMap,
    draftPrompt: generalInitialPlanDraftPromptV2,
    outputSchemaHint: S24_DRAFT_OUTPUT_SCHEMA_HINT,
  };
}

/**
 * Build S-24@4.4.0 token-optimized compact prompt input (`InitialPlanCompactInput@2`) plus
 * lossless external `S24RefMap@1`:
 * - Strips zero-count `fineRoleTotals` from `deckSummary`.
 * - Separates basic lands into a tiny `basicLands` list and pure-mana nonbasic lands into
 *   compact `manaLands` (still keeping short refs citable).
 * - Replaces verbose JSON ability objects with single-line compact descriptors (`C12.a0[triggered L0]`),
 *   dropping default `limit: { kind: "none-stated" }` and `timing: "mana-ability-windows"`.
 */
export function projectInitialPlanCompactInputV2(basic: BasicAnalysisHandoffV7) {
  const full = projectInitialPlanInputV2(basic);
  const factByOracle = new Map(basic.cardFacts.map((f) => [f.oracleId, f]));
  const cardRefByOracle = new Map<string, string>();
  const cardRefToOracleId: Record<string, string> = {};
  const abilityRefToTarget: Record<string, AbilityReference> = {};

  // Always assign C1 (and C2 for partners) to the commander(s) first for maximum LLM reliability.
  const orderedFacts = [
    ...basic.cardFacts.filter((c) => c.zone === "command"),
    ...basic.cardFacts.filter((c) => c.zone !== "command"),
  ];
  orderedFacts.forEach((card, index) => {
    const cardRef = `C${index + 1}`;
    cardRefByOracle.set(card.oracleId, cardRef);
    cardRefToOracleId[cardRef] = card.oracleId;
  });

  const requireCardRef = (oracleId: string) => {
    const ref = cardRefByOracle.get(oracleId);
    if (!ref) throw new Error(`Missing cardRef mapping for oracleId: ${oracleId}.`);
    return ref;
  };

  const basicLands: string[] = [];
  const manaLands: Array<{
    cardRef: string;
    name: string;
    quantity?: number;
    abilities: Array<{ r: string; d: string }>;
    text: string;
  }> = [];
  const cards: Array<{
    cardRef: string;
    name: string;
    zone: string;
    quantity?: number;
    manaValue: number;
    castableManaValue?: number;
    roles?: string[];
    faces: Array<{ typeLine: string; manaCost: string | null; oracleText: string | null }>;
    abilities: Array<{ r: string; d: string }>;
    ruleProcedures?: Array<{ r: string; d: string }>;
  }> = [];

  const orderedFullCards = [
    ...full.cards.filter((c) => c.zone === "command"),
    ...full.cards.filter((c) => c.zone !== "command"),
  ];
  for (const card of orderedFullCards) {
    const cardRef = requireCardRef(card.oracleId);
    const fact = factByOracle.get(card.oracleId)!;
    const abilityDescriptors = card.abilities.map((entry, idx) => {
      const ref = `${cardRef}.a${idx}`;
      abilityRefToTarget[ref] = {
        oracleId: card.oracleId,
        definitionId: entry.definitionId,
        pointer: entry.pointer,
      };
      return formatCompactAbilityDescriptor({ ref, ...entry });
    });
    const procDescriptors = (card.ruleProcedures ?? []).map((entry, idx) => {
      const ref = `${cardRef}.r${idx}`;
      abilityRefToTarget[ref] = {
        oracleId: card.oracleId,
        definitionId: entry.definitionId,
        pointer: entry.pointer,
      };
      return formatCompactAbilityDescriptor({ ref, ...entry });
    });

    if (fact.faces[0]?.supertypes.includes("Basic")) {
      basicLands.push(card.quantity > 1 ? `${card.quantity}x ${card.name}` : card.name);
      continue;
    }

    if (isPureManaNonbasicLand(card, fact)) {
      manaLands.push({
        cardRef,
        name: card.name,
        ...(card.quantity > 1 ? { quantity: card.quantity } : {}),
        abilities: abilityDescriptors,
        text: (card.faces[0]?.oracleText ?? "").replace(/\s+/g, " ").trim(),
      });
      continue;
    }

    const mergedRoles = [...new Set([...(card.fineRoles ?? []), ...(card.roles ?? [])])];
    cards.push({
      cardRef,
      name: card.name,
      zone: card.zone,
      ...(card.quantity > 1 ? { quantity: card.quantity } : {}),
      manaValue: card.manaValue,
      ...(card.castableManaValue !== undefined
        ? { castableManaValue: card.castableManaValue }
        : {}),
      ...(mergedRoles.length > 0 ? { roles: mergedRoles } : {}),
      faces: card.faces.map(({ typeLine, manaCost, oracleText }) => ({
        typeLine,
        manaCost,
        oracleText,
      })),
      abilities: abilityDescriptors,
      ...(procDescriptors.length > 0 ? { ruleProcedures: procDescriptors } : {}),
    });
  }

  const nonZeroFineRoles = (full.deckSummary.fineRoleTotals ?? [])
    .filter((entry) => entry.entities > 0)
    .map(
      (entry) =>
        `${entry.fineRole}:${entry.entities}${entry.repeatableEntities > 0 ? `(rep:${entry.repeatableEntities})` : ""}`,
    );

  const compactInput = {
    schemaVersion: "InitialPlanCompactInput@2" as const,
    deck: full.deck,
    commanders: full.commanders.map(({ oracleId, name }) => ({
      cardRef: requireCardRef(oracleId),
      name,
    })),
    deckSummary: {
      cardTypeCounts: full.deckSummary.cardTypeCounts,
      roleTotals: full.deckSummary.roleTotals.map(
        (r) => `${r.role}:${r.entities}(rep:${r.repeatableEntities})`,
      ),
      ...(nonZeroFineRoles.length > 0 ? { fineRoles: nonZeroFineRoles } : {}),
      nonlandCurve: full.deckSummary.nonlandCurve,
      averageNonlandManaValue: full.deckSummary.averageNonlandManaValue,
      manaQuantities: full.deckSummary.manaQuantities,
      ...(full.deckSummary.openingManaProfile
        ? { openingManaProfile: full.deckSummary.openingManaProfile }
        : {}),
      pipDemand: full.deckSummary.pipDemand,
      landSources: full.deckSummary.landSources,
      producerSources: full.deckSummary.producerSources,
      commanderOnCurve: full.deckSummary.commanderOnCurve.map(({ oracleId, ...rest }) => ({
        cardRef: requireCardRef(oracleId),
        ...rest,
      })),
      ...(full.deckSummary.battlefieldLandGrants.length > 0
        ? {
            battlefieldLandGrants: full.deckSummary.battlefieldLandGrants.map(
              ({ sourceOracleId, ...rest }) => ({
                sourceCardRef: requireCardRef(sourceOracleId),
                ...rest,
              }),
            ),
          }
        : {}),
    },
    ...(basicLands.length > 0 ? { basicLands } : {}),
    ...(manaLands.length > 0 ? { manaLands } : {}),
    cards,
    ...(full.searchPools.length > 0
      ? {
          searchPools: full.searchPools.map(({ oracleId, name, status, count, sampleTargets }) => ({
            cardRef: requireCardRef(oracleId),
            name,
            status,
            count,
            sampleTargets: sampleTargets.slice(0, 6),
          })),
        }
      : {}),
  };

  const refMap: S24RefMap = s24RefMapSchema.parse({
    schemaVersion: "S24RefMap@1",
    snapshotHash: basic.snapshot.contentHash,
    cardRefToOracleId,
    abilityRefToTarget,
  });

  return {
    compactInput,
    refMap,
    promptVersion: S24_DRAFT_PROMPT_VERSION,
    draftPrompt: generalInitialPlanDraftPromptV2,
    outputSchemaHint: S24_DRAFT_OUTPUT_SCHEMA_HINT,
  };
}

/**
 * Deterministically bind an `S24DraftResponse@1` or provider `S24ModelDraftV2` (short refs like "C12.a0" / "C1")
 * into a standard `InitialPlanResponse@2` using the read-only `S24RefMap@1`. Fail-fast on any unknown or duplicate ref.
 */
export function bindS24DraftToResponseV2(
  refMap: S24RefMap,
  rawDraft: unknown,
): InitialPlanResponseV2 {
  const parsedMap = s24RefMapSchema.parse(refMap);
  const normalizedDraft =
    rawDraft !== null && typeof rawDraft === "object" && !("schemaVersion" in rawDraft)
      ? { schemaVersion: "S24DraftResponse@1", ...(rawDraft as Record<string, unknown>) }
      : rawDraft;
  const draft = s24DraftResponseSchema.parse(normalizedDraft);

  const resolveEvidenceRefs = (refs: readonly string[], label: string): AbilityReference[] => {
    const seenRaw = new Set<string>();
    const seenResolved = new Set<string>();
    const results: AbilityReference[] = [];
    for (const ref of refs) {
      if (seenRaw.has(ref)) {
        throw new Error(`Duplicate short ability ref "${ref}" in ${label}.`);
      }
      seenRaw.add(ref);
      let resolvedKey = ref;
      if (!ref.includes(".")) {
        if (!parsedMap.cardRefToOracleId[ref]) {
          throw new Error(`Unknown short card ref "${ref}" in ${label}.`);
        }
        const preferred = `${ref}.a0`;
        const preferredRule = `${ref}.r0`;
        if (parsedMap.abilityRefToTarget[preferred]) {
          resolvedKey = preferred;
        } else if (parsedMap.abilityRefToTarget[preferredRule]) {
          resolvedKey = preferredRule;
        } else {
          const fallbackKey = Object.keys(parsedMap.abilityRefToTarget).find((k) =>
            k.startsWith(`${ref}.`),
          );
          if (!fallbackKey) {
            throw new Error(`No ability or rule ref registered for card "${ref}" in ${label}.`);
          }
          resolvedKey = fallbackKey;
        }
      }
      const target = parsedMap.abilityRefToTarget[resolvedKey];
      if (!target) {
        throw new Error(`Unknown short ability ref "${ref}" in ${label}.`);
      }
      if (seenResolved.has(resolvedKey)) continue;
      seenResolved.add(resolvedKey);
      results.push(target);
    }
    return results;
  };

  const resolveCardRefs = (
    refs: readonly string[] | undefined,
    label: string,
  ): string[] | undefined => {
    if (!refs) return undefined;
    const seen = new Set<string>();
    return refs.map((ref) => {
      if (seen.has(ref)) {
        throw new Error(`Duplicate short card ref "${ref}" in ${label}.`);
      }
      seen.add(ref);
      const oracleId = parsedMap.cardRefToOracleId[ref];
      if (!oracleId) {
        throw new Error(`Unknown short card ref "${ref}" in ${label}.`);
      }
      return oracleId;
    });
  };

  const phases = draft.phases.map(({ evidenceRefs, ...rest }) => ({
    ...rest,
    evidence: resolveEvidenceRefs(evidenceRefs, `phase(${rest.phase})`),
  })) as InitialPlanResponseV2["phases"];

  const paths = draft.paths.map(({ evidenceRefs, keySlotCardRefs, ...rest }, idx) => {
    const keySlotOracleIds = resolveCardRefs(keySlotCardRefs, `path[${idx}].keySlotCardRefs`);
    return {
      ...rest,
      evidence: resolveEvidenceRefs(evidenceRefs, `path[${idx}]`),
      ...(keySlotOracleIds !== undefined ? { keySlotOracleIds } : {}),
    };
  });

  const mulliganGuide = draft.mulliganGuide
    ? {
        keepCriteria: draft.mulliganGuide.keepCriteria,
        shipCriteria: draft.mulliganGuide.shipCriteria,
        evidence: resolveEvidenceRefs(draft.mulliganGuide.evidenceRefs, "mulliganGuide"),
      }
    : undefined;

  const sequencingTips =
    draft.sequencingTips && draft.sequencingTips.length > 0
      ? draft.sequencingTips.map((item, idx) => ({
          tip: item.tip,
          evidence: resolveEvidenceRefs(item.evidenceRefs, `sequencingTips[${idx}]`),
        }))
      : undefined;

  return initialPlanResponseV2Schema.parse({
    schemaVersion: "InitialPlanResponse@2",
    phases,
    paths,
    ...(mulliganGuide ? { mulliganGuide } : {}),
    ...(sequencingTips ? { sequencingTips } : {}),
  });
}

export type S24ProviderExecutionResult = {
  initialPlan: InitialPlanCandidatesV2;
  refMap: S24RefMap;
  draftOutput: S24ModelDraftV2;
  providerResponse: Omit<ModelGenerateResponse<S24ModelDraftV2>, "output" | "rawOutput">;
};

/**
 * Direct `provider-api` execution adapter for S-24@4.4.0 using `ModelProvider`
 * (e.g. `OpenAICompatibleModelProvider` or `MockModelProvider`).
 * Strictly fail-fast: zero retries, zero markdown stripping, deterministic lossless ref binding.
 */
export async function executeS24WithModelProvider(params: {
  basic: BasicAnalysisHandoffV7;
  provider: ModelProvider;
  modelSnapshot: string;
  maximumOutputTokens?: number;
  timeoutMs?: number;
  reasoningEffort?: import("@/lib/workflow/model-provider-contracts").ModelReasoningEffort;
}): Promise<S24ProviderExecutionResult> {
  const { compactInput, refMap, promptVersion, draftPrompt, outputSchemaHint } =
    projectInitialPlanCompactInputV2(params.basic);
  const { schemaVersion: _omittedSchemaVersion, ...modelSchemaHint } = outputSchemaHint;
  void _omittedSchemaVersion;
  const commanderRefList = compactInput.commanders
    .map((c) => `${c.cardRef} (${c.name})`)
    .join(", ");
  const systemMessage = [
    draftPrompt,
    `ABILITY REF FORMAT: Each card's abilities array uses {"r":"C1.a0","d":"..."}. Inside evidenceRefs, output ONLY the bare "r" string (e.g. "C1.a0", "C12.r0") — NEVER append descriptions or brackets.`,
    `COMMANDER REQUIREMENT: This deck's commander(s) are: ${commanderRefList}. Whenever a path sets commanderDependence to "required", that path's evidenceRefs MUST include at least one commander ability ref (e.g. "C1.a0").`,
    "DECK ARCHITECTURE CHECK: Always inspect deckSummary.cardTypeCounts (especially mainboardCreatures) alongside the commander's abilities. When mainboardCreatures is very low (e.g. <= 10) and the commander or spells reveal/cheat creatures from library onto the battlefield, inspect EVERY mainboard creature to identify the exact ETB/blink/combo chain the deck is engineered to hit.",
    "CONCISENESS & STRICT JSON: Return compact, single-object valid JSON (no markdown fences, no trailing text, no extra keys, NO schemaVersion field). Keep prose concise (1-3 crisp sentences per phase/path, 3-4 paths total) so the entire JSON fits comfortably within 3,000-4,000 tokens.",
    JSON.stringify(modelSchemaHint),
  ].join("\n\n");
  const response = await params.provider.generate<S24ModelDraftV2>({
    promptVersion,
    modelSnapshot: params.modelSnapshot,
    messages: [
      { role: "system", content: systemMessage },
      { role: "user", content: JSON.stringify(compactInput) },
    ],
    outputSchema: s24ModelDraftV2Schema,
    maximumOutputTokens: params.maximumOutputTokens ?? 32_000,
    timeoutMs: params.timeoutMs ?? 300_000,
    ...(params.reasoningEffort !== undefined ? { reasoningEffort: params.reasoningEffort } : {}),
  });

  const boundResponse = bindS24DraftToResponseV2(refMap, response.output);
  const initialPlan = assembleInitialPlanV2(params.basic, boundResponse);

  return {
    initialPlan,
    refMap,
    draftOutput: response.output,
    providerResponse: {
      modelFamily: response.modelFamily,
      modelSnapshot: response.modelSnapshot,
      promptVersion: response.promptVersion,
      providerRequestId: response.providerRequestId,
      tokenUsage: response.tokenUsage,
      durationMs: response.durationMs,
    },
  };
}
