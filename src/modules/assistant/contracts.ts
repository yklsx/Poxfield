import { z } from "zod";

export const ASSISTANT_WORKFLOW_ID = "assistant-deck-tuning" as const;
export const ASSISTANT_WORKFLOW_VERSION = "1.0.0" as const;
export const ASSISTANT_CHAT_WORKFLOW_ID = "assistant-deck-advisor-v2" as const;
export const ASSISTANT_CHAT_WORKFLOW_VERSION = "2.0.0" as const;

const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/);
const nonEmpty = z.string().min(1);
const identityColorSchema = z.enum(["W", "U", "B", "R", "G"]);
const manaColorSchema = z.enum(["W", "U", "B", "R", "G", "C"]);

export const assistantGoalTagSchema = z.enum([
  "improve-consistency",
  "lower-bracket-or-power",
  "preserve-theme",
  "increase-resilience",
  "budget-control",
  "fix-structural-gaps",
]);
export type AssistantGoalTag = z.infer<typeof assistantGoalTagSchema>;

const GOAL_TAG_ALIASES: Record<string, AssistantGoalTag> = {
  "improve-consistency": "improve-consistency",
  "consistency": "improve-consistency",
  "increase-consistency": "improve-consistency",
  "mana-consistency": "improve-consistency",
  "lower-bracket-or-power": "lower-bracket-or-power",
  "lower-power": "lower-bracket-or-power",
  "lower-bracket": "lower-bracket-or-power",
  "de-power": "lower-bracket-or-power",
  "preserve-theme": "preserve-theme",
  "theme": "preserve-theme",
  "keep-theme": "preserve-theme",
  "increase-resilience": "increase-resilience",
  "improve-resilience": "increase-resilience",
  "resilience": "increase-resilience",
  "protection": "increase-resilience",
  "budget-control": "budget-control",
  "budget": "budget-control",
  "lower-budget": "budget-control",
  "fix-structural-gaps": "fix-structural-gaps",
  "structural-gaps": "fix-structural-gaps",
  "fill-gaps": "fix-structural-gaps",
  "win-conversion": "fix-structural-gaps",
  "card-advantage": "fix-structural-gaps",
  "interaction": "fix-structural-gaps",
  "ramp": "improve-consistency",
  "mana-fixing": "improve-consistency",
  "tutors": "improve-consistency",
};

const assistantGoalTagInputSchema = z.preprocess((value) => {
  if (typeof value !== "string") return value;
  const key = value.trim().toLowerCase().replace(/[\s_]+/g, "-");
  return GOAL_TAG_ALIASES[key] ?? key;
}, assistantGoalTagSchema);

export const assistantBanCategorySchema = z.enum([
  "game-changers",
  "permanent-fast-mana",
  "extra-turns",
  "mass-land-denial",
  "tutors",
]);
export type AssistantBanCategory = z.infer<typeof assistantBanCategorySchema>;

export const assistantBudgetConstraintSchema = z
  .strictObject({
    currency: z.literal("USD").default("USD"),
    mode: z.enum(["total-added-usd", "per-card-usd", "both"]).default("total-added-usd"),
    maxTotalAddedUsd: z.number().finite().positive().max(100_000).optional(),
    maxPerCardUsd: z.number().finite().positive().max(100_000).optional(),
    strictUnknownPrice: z.literal(true).default(true),
  })
  .superRefine((val, ctx) => {
    if (
      (val.mode === "total-added-usd" || val.mode === "both") &&
      val.maxTotalAddedUsd === undefined
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["maxTotalAddedUsd"],
        message: "maxTotalAddedUsd is required when budget mode includes total-added-usd.",
      });
    }
    if ((val.mode === "per-card-usd" || val.mode === "both") && val.maxPerCardUsd === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["maxPerCardUsd"],
        message: "maxPerCardUsd is required when budget mode includes per-card-usd.",
      });
    }
  });
export type AssistantBudgetConstraint = z.infer<typeof assistantBudgetConstraintSchema>;

export const assistantDeckEntryInputSchema = z.strictObject({
  name: z.string().trim().min(1).max(300),
  quantity: z.number().int().positive().max(100),
});
export type AssistantDeckEntryInput = z.infer<typeof assistantDeckEntryInputSchema>;

export const assistantConversationTurnSchema = z.strictObject({
  role: z.enum(["user", "assistant"]),
  summary: z.string().trim().min(1).max(600),
  createdAt: nonEmpty,
});
export type AssistantConversationTurn = z.infer<typeof assistantConversationTurnSchema>;

export const assistantConversationContextSchema = z.strictObject({
  schemaVersion: z.literal("AssistantConversationContext@1"),
  sessionId: nonEmpty.max(120),
  baseAnalysisDeckKey: sha256Schema,
  recentTurns: z.array(assistantConversationTurnSchema).max(20),
  confirmedClarifications: z.array(z.string().trim().min(1).max(300)).max(20),
  rejectedOracleIds: z.array(nonEmpty).max(100),
});
export type AssistantConversationContext = z.infer<typeof assistantConversationContextSchema>;

export const assistantProposalRequestSchema = z.strictObject({
  schemaVersion: z.literal("AssistantProposalRequest@1"),
  deckId: nonEmpty.max(120),
  analysisRunId: nonEmpty.max(120),
  deckName: z.string().trim().min(1).max(200),
  commanders: z.array(assistantDeckEntryInputSchema).min(1).max(2),
  mainboard: z.array(assistantDeckEntryInputSchema).min(1).max(250),
  maybeboard: z.array(assistantDeckEntryInputSchema).max(300).optional(),
  companions: z.array(assistantDeckEntryInputSchema).max(2).optional(),
  primaryGoal: assistantGoalTagSchema,
  secondaryGoals: z.array(assistantGoalTagSchema).max(3).optional(),
  userPrompt: z.string().trim().max(2000).default(""),
  keepOracleIds: z.array(nonEmpty).max(100).optional(),
  banOracleIds: z.array(nonEmpty).max(200).optional(),
  banCategories: z.array(assistantBanCategorySchema).max(5).optional(),
  requestedCutNames: z.array(z.string().trim().min(1).max(200)).max(20).optional(),
  requestedAddNames: z.array(z.string().trim().min(1).max(200)).max(20).optional(),
  budget: assistantBudgetConstraintSchema.optional(),
  maxSwapPlans: z.number().int().min(1).max(5).default(4),
  maxTotalSwappedCards: z.number().int().min(1).max(20).default(10),
  preferMaybeboard: z.boolean().default(false),
  preferredLangOverride: z.string().trim().min(2).max(8).optional(),
  allowStaleAnalysis: z.boolean().default(false),
  conversationContext: assistantConversationContextSchema.optional(),
});
export type AssistantProposalRequest = z.infer<typeof assistantProposalRequestSchema>;

export const assistantRoleFilterTagSchema = z.enum([
  "ramp",
  "mana-rock",
  "land-ramp",
  "card-draw",
  "tutor",
  "removal",
  "board-wipe",
  "counterspell",
  "graveyard-hate",
  "protection",
  "recursion",
  "enchantment-synergy",
  "artifact-synergy",
  "sacrifice-outlet",
  "token-generator",
  "lifegain",
  "untapped-land",
  "fixing-land",
  "graveyard-enabler",
  "blink-flicker",
  "clone-copy",
  "etb-value-creature",
  "modal-utility-land",
  "cheap-interaction",
  "etb-death-outlet",
  "looter-discard",
  "creature-ramp",
  "creature-removal",
  "utility-untapped-land",
  "free-sac-outlet",
  "counter-synergy",
  "trigger-or-token-doubler",
  "cost-reducer",
  "stax-lock",
  "untap-engine",
]);
export type AssistantRoleFilterTag = z.infer<typeof assistantRoleFilterTagSchema>;

const ROLE_TAG_ALIASES: Record<string, AssistantRoleFilterTag> = {
  ramp: "ramp",
  "mana-acceleration": "ramp",
  "fast-mana": "ramp",
  "mana-rock": "mana-rock",
  "mana-rocks": "mana-rock",
  "land-ramp": "land-ramp",
  "card-draw": "card-draw",
  draw: "card-draw",
  "card-advantage": "card-draw",
  "card-selection": "card-draw",
  "draw-selection": "card-draw",
  cantrip: "card-draw",
  tutor: "tutor",
  tutors: "tutor",
  "entomb-tutor": "tutor",
  removal: "removal",
  "spot-removal": "removal",
  "single-removal": "removal",
  interaction: "cheap-interaction",
  "board-wipe": "board-wipe",
  "board-wipes": "board-wipe",
  sweeper: "board-wipe",
  counterspell: "counterspell",
  counter: "counterspell",
  "graveyard-hate": "graveyard-hate",
  protection: "protection",
  "protection-evasion": "protection",
  recursion: "recursion",
  reanimate: "recursion",
  reanimation: "recursion",
  reanimator: "recursion",
  "graveyard-recursion": "recursion",
  "enchantment-synergy": "enchantment-synergy",
  "artifact-synergy": "artifact-synergy",
  "sacrifice-outlet": "sacrifice-outlet",
  "sac-outlet": "sacrifice-outlet",
  sacrifice: "sacrifice-outlet",
  "token-generator": "token-generator",
  tokens: "token-generator",
  lifegain: "lifegain",
  "untapped-land": "untapped-land",
  "fixing-land": "fixing-land",
  "mana-fixing": "fixing-land",
  "graveyard-enabler": "graveyard-enabler",
  "graveyard-synergy": "graveyard-enabler",
  "self-mill": "graveyard-enabler",
  mill: "graveyard-enabler",
  surveil: "graveyard-enabler",
  discard: "graveyard-enabler",
  "blink-flicker": "blink-flicker",
  blink: "blink-flicker",
  flicker: "blink-flicker",
  "clone-copy": "clone-copy",
  clone: "clone-copy",
  copy: "clone-copy",
  "etb-value-creature": "etb-value-creature",
  "etb-creature": "etb-value-creature",
  "modal-utility-land": "modal-utility-land",
  "utility-land": "modal-utility-land",
  "cheap-interaction": "cheap-interaction",
  "instant-interaction": "cheap-interaction",
  "etb-death-outlet": "etb-death-outlet",
  "drain-outlet": "etb-death-outlet",
  "death-drain": "etb-death-outlet",
  "aristocrats-payoff": "etb-death-outlet",
  "win-outlet": "etb-death-outlet",
  "looter-discard": "looter-discard",
  looter: "looter-discard",
  "discard-outlet": "looter-discard",
  "creature-ramp": "creature-ramp",
  "creature-removal": "creature-removal",
  "utility-untapped-land": "utility-untapped-land",
  "free-sac-outlet": "free-sac-outlet",
  "free-sacrifice-outlet": "free-sac-outlet",
  "repeatable-sac-outlet": "free-sac-outlet",
  "counter-synergy": "counter-synergy",
  counters: "counter-synergy",
  proliferate: "counter-synergy",
  "plus-one-counters": "counter-synergy",
  "trigger-or-token-doubler": "trigger-or-token-doubler",
  "token-doubler": "trigger-or-token-doubler",
  "trigger-doubler": "trigger-or-token-doubler",
  "etb-doubler": "trigger-or-token-doubler",
  doubler: "trigger-or-token-doubler",
  "cost-reducer": "cost-reducer",
  "cost-reduction": "cost-reducer",
  "spell-cost-reducer": "cost-reducer",
  "stax-lock": "stax-lock",
  stax: "stax-lock",
  "hatebear": "stax-lock",
  "rule-of-law": "stax-lock",
  "untap-engine": "untap-engine",
  untapper: "untap-engine",
  untap: "untap-engine",
};

const optNullish = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess((v) => (v === null || v === "" ? undefined : v), schema.optional());
const arrDefault = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess((v) => (v === null || v === undefined ? [] : v), schema);

const clampIntOptional = (min: number, max: number) =>
  z.preprocess((v) => {
    if (v === null || v === undefined || v === "") return undefined;
    const n = typeof v === "number" ? v : Number(v);
    if (!Number.isFinite(n)) return undefined;
    return Math.min(max, Math.max(min, Math.round(n)));
  }, z.number().int().min(min).max(max).optional());

const clampIntDefault = (min: number, max: number, fallback: number) =>
  z.preprocess((v) => {
    if (v === null || v === undefined || v === "") return fallback;
    const n = typeof v === "number" ? v : Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, Math.round(n)));
  }, z.number().int().min(min).max(max));

const normalizeStringArray = (maxItems: number, maxLen: number) =>
  z.preprocess((v) => {
    if (v === null || v === undefined || v === "") return undefined;
    const arr = Array.isArray(v) ? v : typeof v === "string" ? [v] : [];
    const cleaned = arr
      .filter((x): x is string => typeof x === "string")
      .map((x) => x.trim().slice(0, maxLen))
      .filter((x) => x.length > 0)
      .slice(0, maxItems);
    return cleaned.length > 0 ? cleaned : undefined;
  }, z.array(z.string().min(1).max(maxLen)).max(maxItems).optional());

const normalizeProducedMana = z.preprocess((v) => {
  if (v === null || v === undefined) return undefined;
  const arr = Array.isArray(v) ? v : typeof v === "string" ? [...v] : [];
  const valid = new Set(["W", "U", "B", "R", "G", "C"]);
  const cleaned = [
    ...new Set(
      arr
        .filter((x): x is string => typeof x === "string")
        .map((x) => x.trim().toUpperCase().replace(/[{}]/g, ""))
        .filter((x) => valid.has(x)),
    ),
  ].slice(0, 6);
  return cleaned.length > 0 ? cleaned : undefined;
}, z.array(manaColorSchema).max(6).optional());

const normalizeRoleTags = z.preprocess((v) => {
  if (v === null || v === undefined) return undefined;
  const arr = Array.isArray(v) ? v : typeof v === "string" ? [v] : [];
  const mapped: AssistantRoleFilterTag[] = [];
  for (const raw of arr) {
    if (typeof raw !== "string") continue;
    const key = raw.trim().toLowerCase().replace(/[\s_]+/g, "-");
    const hit = ROLE_TAG_ALIASES[key];
    if (hit && !mapped.includes(hit)) mapped.push(hit);
  }
  return mapped.length > 0 ? mapped.slice(0, 3) : undefined;
}, z.array(assistantRoleFilterTagSchema).max(3).optional());

const normalizeShortRef = (prefix: "d" | "k") =>
  z.preprocess((v) => {
    if (typeof v !== "string") return v;
    const trimmed = v.trim();
    const m = trimmed.match(new RegExp(`^${prefix}\\s*(\\d+)(?:\\s*[:|].*)?$`, "i"));
    return m ? `${prefix}${m[1]}` : trimmed;
  }, z.string().regex(prefix === "d" ? /^d\d+$/ : /^k\d+$/));

const normalizePrefixedRefArray = (prefix: "d" | "e", maxItems: number) =>
  z.preprocess((v) => {
    if (v === null || v === undefined) return [];
    const arr = Array.isArray(v) ? v : typeof v === "string" ? [v] : [];
    const rx = new RegExp(`^${prefix}\\s*(\\d+)(?:\\s*[:|].*)?$`, "i");
    const out: string[] = [];
    for (const raw of arr) {
      if (typeof raw !== "string") continue;
      const m = raw.trim().match(rx);
      if (m) {
        const normalized = `${prefix}${m[1]}`;
        if (!out.includes(normalized)) out.push(normalized);
      }
    }
    return out.slice(0, maxItems);
  }, z.array(z.string().regex(prefix === "d" ? /^d\d+$/ : /^e\d+$/)).max(maxItems));

const normalizeDirectionsArray = z.preprocess((v) => {
  if (typeof v === "string") return [v];
  if (Array.isArray(v)) return v.slice(0, 3);
  return v;
}, z.array(assistantGoalTagInputSchema).min(1).max(3));

const clampFloatOptional = (min: number, max: number) =>
  z.preprocess((v) => {
    if (v === null || v === undefined || v === "") return undefined;
    const n = typeof v === "number" ? v : Number(v);
    if (!Number.isFinite(n)) return undefined;
    return Math.round(Math.min(max, Math.max(min, n)) * 100) / 100;
  }, z.number().finite().min(min).max(max).optional());

const searchSortBySchema = z.preprocess((v) => {
  if (typeof v !== "string" || !v.trim()) return undefined;
  const k = v.trim().toLowerCase().replace(/[\s_]+/g, "-");
  if (k === "budget" || k === "price" || k === "cheapest") return "budget-first";
  if (k === "mv" || k === "cmc" || k === "mana-value") return "low-mv";
  if (k === "tags" || k === "relevance" || k === "synergy") return "tag-match";
  if (k === "popular" || k === "edhrec" || k === "rank") return "edhrec-popular";
  return k;
}, z.enum(["edhrec-popular", "budget-first", "low-mv", "tag-match"]).optional());

export const assistantCandidateSubQuerySchema = z.object({
  queryId: z.preprocess(
    (v) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 60) : "q1"),
    nonEmpty.max(60),
  ),
  purpose: z.preprocess(
    (v) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 300) : "Candidate search"),
    nonEmpty.max(300),
  ),
  targetGoal: z.preprocess(
    (v) => (v === null || v === undefined || v === "" ? "improve-consistency" : v),
    assistantGoalTagInputSchema,
  ),
  oracleTags: normalizeStringArray(4, 60),
  oracleTagMatchMode: z.preprocess(
    (v) => (v === "all" || v === "any" ? v : undefined),
    z.enum(["any", "all"]).optional(),
  ),
  forgeSynergyTags: normalizeStringArray(4, 40),
  types: normalizeStringArray(4, 40),
  subtypes: normalizeStringArray(4, 40),
  excludeTypes: normalizeStringArray(4, 40),
  manaValueMin: clampIntOptional(0, 20),
  manaValueMax: clampIntOptional(0, 20),
  priceUsdMin: clampFloatOptional(0, 100_000),
  priceUsdMax: clampFloatOptional(0, 100_000),
  edhrecRankMax: clampIntOptional(1, 50_000),
  powerMax: clampIntOptional(0, 20),
  toughnessMax: clampIntOptional(0, 20),
  producedMana: normalizeProducedMana,
  keywords: normalizeStringArray(4, 40),
  oracleTerms: normalizeStringArray(4, 80),
  isLand: optNullish(z.boolean()),
  untappedLandOnly: optNullish(z.boolean()),
  isMdfcLand: optNullish(z.boolean()),
  roleTags: normalizeRoleTags,
  namedCards: normalizeStringArray(8, 160),
  sortBy: searchSortBySchema,
  limit: clampIntDefault(1, 20, 10),
});
export type AssistantCandidateSubQuery = z.infer<typeof assistantCandidateSubQuerySchema>;

export const assistantCandidateSearchPlanSchema = z.object({
  schemaVersion: z.preprocess(
    (v) => (v === null || v === undefined || v === "" ? "AssistantCandidateSearchPlan@1" : v),
    z.literal("AssistantCandidateSearchPlan@1"),
  ),
  outcome: z.enum(["search", "needs-clarification"]),
  clarifyingQuestions: z.preprocess(
    (v) =>
      Array.isArray(v)
        ? v
            .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
            .map((x) => x.trim().slice(0, 400))
            .slice(0, 3)
        : [],
    z.array(z.string().trim().min(1).max(400)).max(3),
  ),
  queries: z.preprocess(
    (v) => (Array.isArray(v) ? v.slice(0, 8) : []),
    z.array(assistantCandidateSubQuerySchema).max(8),
  ),
});
export type AssistantCandidateSearchPlan = z.infer<typeof assistantCandidateSearchPlanSchema>;

export const assistantCandidateCardSchema = z.strictObject({
  shortRef: z.string().regex(/^k\d+$/),
  oracleId: nonEmpty,
  name: nonEmpty,
  manaCost: z.string().nullable(),
  manaValue: z.number().nonnegative(),
  typeLine: nonEmpty,
  oracleText: z.string().nullable(),
  colorIdentity: z.array(identityColorSchema),
  producedMana: z.array(manaColorSchema),
  keywords: z.array(z.string()),
  isLand: z.boolean(),
  isAlwaysTappedLand: z.boolean(),
  priceUsd: z.number().finite().nonnegative().nullable(),
  edhrecRank: z.number().int().positive().nullable(),
  roleTags: z.array(z.string()),
  matchedQueryIds: z.array(nonEmpty),
  source: z.enum(["local-db", "maybeboard", "user-requested"]),
  isGameChanger: z.boolean(),
  isPermanentFastManaGc: z.boolean(),
});
export type AssistantCandidateCard = z.infer<typeof assistantCandidateCardSchema>;

export const assistantCandidatePoolSchema = z.strictObject({
  schemaVersion: z.literal("AssistantCandidatePool@1"),
  cardDataVersion: nonEmpty,
  commanderPolicyVersion: nonEmpty,
  bracketPolicyVersion: nonEmpty,
  priceSnapshotDate: z.string().nullable(),
  poolHash: sha256Schema,
  candidates: z.array(assistantCandidateCardSchema),
});
export type AssistantCandidatePool = z.infer<typeof assistantCandidatePoolSchema>;

export const richTextSegmentSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("text"),
    text: z.string(),
  }),
  z.strictObject({
    type: z.literal("card-ref"),
    displayText: nonEmpty,
    oracleId: nonEmpty,
    zone: z.enum(["deck", "candidate"]),
  }),
]);
export type RichTextSegment = z.infer<typeof richTextSegmentSchema>;

export const localizedCardPreviewSchema = z.strictObject({
  oracleId: nonEmpty,
  canonicalName: nonEmpty,
  displayName: nonEmpty,
  preferredLang: nonEmpty,
  imageLang: nonEmpty,
  fellBackToEnglish: z.boolean(),
  imageUrl: z.string().url().nullable(),
  fallbackImageUrl: z.string().url().nullable(),
  manaCost: z.string().nullable(),
  manaValue: z.number().nonnegative(),
  typeLine: nonEmpty,
  priceUsd: z.number().finite().nonnegative().nullable(),
  priceSnapshotDate: z.string().nullable(),
  isGameChanger: z.boolean(),
  isPermanentFastManaGc: z.boolean(),
});
export type LocalizedCardPreview = z.infer<typeof localizedCardPreviewSchema>;

// Compact LLM draft output schema (short refs d*/k*/e*, zero UUIDs, zero URLs).
// Applies deterministic surface-format normalization (stripping benign extra keys, normalizing
// ref casing and length bounds) while preserving 100% strict grounding, legality, symmetry,
// and privacy fail-fast enforcement in A-07.
export const assistantDraftOutputSchema = z.object({
  outcome: z.preprocess(
    (v) => (v === null || v === undefined || v === "" ? "proposals-ready" : v),
    z.enum(["proposals-ready", "out-of-coverage"]),
  ),
  responseLang: z.preprocess(
    (v) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 12) : "en"),
    nonEmpty.max(12),
  ),
  overview: z.preprocess(
    (v) => (typeof v === "string" ? v.trim().slice(0, 2400) : v),
    z.string().trim().min(1).max(2400),
  ),
  coverageNote: optNullish(
    z.preprocess((v) => (typeof v === "string" ? v.trim().slice(0, 800) : v), z.string().max(800)),
  ),
  recommendedCuts: z.preprocess(
    (v) => (Array.isArray(v) ? v.slice(0, 15) : []),
    z
      .array(
        z.object({
          ref: normalizeShortRef("d"),
          maxCutQty: clampIntDefault(1, 40, 1),
          directions: normalizeDirectionsArray,
          reason: z.preprocess(
            (v) => (typeof v === "string" ? v.trim().slice(0, 600) : v),
            z.string().trim().min(1).max(600),
          ),
          evidenceRefs: normalizePrefixedRefArray("e", 6),
        }),
      )
      .max(15),
  ),
  recommendedAdds: z.preprocess(
    (v) => (Array.isArray(v) ? v.slice(0, 18) : []),
    z
      .array(
        z.object({
          ref: normalizeShortRef("k"),
          directions: normalizeDirectionsArray,
          reason: z.preprocess(
            (v) => (typeof v === "string" ? v.trim().slice(0, 600) : v),
            z.string().trim().min(1).max(600),
          ),
          synergyRefs: normalizePrefixedRefArray("d", 6),
          tradeoff: z.preprocess(
            (v) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 400) : "-"),
            z.string().trim().min(1).max(400),
          ),
          evidenceRefs: normalizePrefixedRefArray("e", 6),
        }),
      )
      .max(18),
  ),
  swapPlans: z.preprocess(
    (v) => (Array.isArray(v) ? v.slice(0, 5) : []),
    z
      .array(
        z.object({
          planKey: z.preprocess(
            (v) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 60) : "plan"),
            z.string().trim().min(1).max(60),
          ),
          title: z.preprocess(
            (v) => (typeof v === "string" ? v.trim().slice(0, 200) : v),
            z.string().trim().min(1).max(200),
          ),
          direction: assistantGoalTagInputSchema,
          mutuallyExclusiveGroup: optNullish(z.string().trim().min(1).max(60)),
          cuts: z
            .array(
              z.object({
                ref: normalizeShortRef("d"),
                quantity: clampIntDefault(1, 40, 1),
              }),
            )
            .min(1)
            .max(10),
          adds: z
            .array(
              z.object({
                ref: normalizeShortRef("k"),
                quantity: clampIntDefault(1, 40, 1),
              }),
            )
            .min(1)
            .max(10),
          planRationale: z.preprocess(
            (v) => (typeof v === "string" ? v.trim().slice(0, 800) : v),
            z.string().trim().min(1).max(800),
          ),
          caveats: z.preprocess(
            (v) =>
              Array.isArray(v)
                ? v
                    .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
                    .map((x) => x.trim().slice(0, 320))
                    .slice(0, 4)
                : [],
            z.array(z.string().trim().min(1).max(320)).max(4),
          ),
        }),
      )
      .max(5),
  ),
});
export type AssistantDraftOutput = z.infer<typeof assistantDraftOutputSchema>;

export const assistantImpactWarningSchema = z.strictObject({
  severity: z.enum(["info", "warning", "critical"]),
  code: z.enum([
    "AFFECTS_CONFIRMED_COMBO",
    "AFFECTS_DISCOVERED_ENGINE",
    "AFFECTS_SYNERGY_ANCHOR",
    "AFFECTS_SYNERGY_FUEL",
    "AFFECTS_GAME_PLAN",
    "COMPANION_REVIEW_REQUIRED",
    "UNKNOWN_CARD_PRICE",
    "ADDS_GAME_CHANGER",
    "ADDS_PERMANENT_FAST_MANA",
  ]),
  message: nonEmpty,
  oracleIds: z.array(nonEmpty),
});
export type AssistantImpactWarning = z.infer<typeof assistantImpactWarningSchema>;

export const assistantValidationIssueSchema = z.strictObject({
  code: nonEmpty,
  message: nonEmpty,
  oracleIds: z.array(nonEmpty).default([]),
});
export type AssistantValidationIssue = z.infer<typeof assistantValidationIssueSchema>;

export const assistantValidationResultSchema = z.strictObject({
  valid: z.boolean(),
  errors: z.array(assistantValidationIssueSchema),
  warnings: z.array(assistantImpactWarningSchema),
});
export type AssistantValidationResult = z.infer<typeof assistantValidationResultSchema>;

export const assistantDeterministicDeltaSchema = z.strictObject({
  totalCutQuantity: z.number().int().nonnegative(),
  totalAddQuantity: z.number().int().nonnegative(),
  averageNonlandMvBefore: z.number().nonnegative(),
  averageNonlandMvAfter: z.number().nonnegative(),
  landCountBefore: z.number().int().nonnegative(),
  landCountAfter: z.number().int().nonnegative(),
  alwaysTappedLandCountBefore: z.number().int().nonnegative(),
  alwaysTappedLandCountAfter: z.number().int().nonnegative(),
  gameChangerCountBefore: z.number().int().nonnegative(),
  gameChangerCountAfter: z.number().int().nonnegative(),
  permanentFastManaGcBefore: z.number().int().nonnegative(),
  permanentFastManaGcAfter: z.number().int().nonnegative(),
  totalAddedUsdKnown: z.number().nonnegative(),
  unknownPriceAddOracleIds: z.array(nonEmpty),
  maxSingleAddedUsd: z.number().nonnegative().nullable(),
  priceSnapshotDate: z.string().nullable(),
  bracketPolicyVersion: nonEmpty,
});
export type AssistantDeterministicDelta = z.infer<typeof assistantDeterministicDeltaSchema>;

export const assistantResolvedEvidenceRefSchema = z.strictObject({
  evidenceId: nonEmpty,
  kind: z.enum([
    "goal-target",
    "diagnostic",
    "confirmed-combo",
    "discovered-engine",
    "synergy-anchor",
    "synergy-group",
    "vulnerability",
    "mana-bottleneck",
    "anti-synergy",
    "plan-path",
  ]),
  label: nonEmpty,
});
export type AssistantResolvedEvidenceRef = z.infer<typeof assistantResolvedEvidenceRefSchema>;

export const assistantRecommendedCutSchema = z.strictObject({
  oracleId: nonEmpty,
  name: nonEmpty,
  maxCutQty: z.number().int().positive(),
  directions: z.array(assistantGoalTagSchema).min(1),
  reason: nonEmpty,
  reasonSegments: z.array(richTextSegmentSchema),
  evidenceRefs: z.array(assistantResolvedEvidenceRefSchema),
  impactWarnings: z.array(assistantImpactWarningSchema),
});
export type AssistantRecommendedCut = z.infer<typeof assistantRecommendedCutSchema>;

export const assistantRecommendedAddSchema = z.strictObject({
  oracleId: nonEmpty,
  name: nonEmpty,
  directions: z.array(assistantGoalTagSchema).min(1),
  reason: nonEmpty,
  reasonSegments: z.array(richTextSegmentSchema),
  synergyWithOracleIds: z.array(nonEmpty),
  tradeoff: nonEmpty,
  tradeoffSegments: z.array(richTextSegmentSchema),
  evidenceRefs: z.array(assistantResolvedEvidenceRefSchema),
  source: z.enum(["local-db", "maybeboard", "user-requested"]),
  priceUsd: z.number().nonnegative().nullable(),
});
export type AssistantRecommendedAdd = z.infer<typeof assistantRecommendedAddSchema>;

export const assistantSwapQuantityItemSchema = z.strictObject({
  oracleId: nonEmpty,
  name: nonEmpty,
  quantity: z.number().int().positive(),
});
export type AssistantSwapQuantityItem = z.infer<typeof assistantSwapQuantityItemSchema>;

export const assistantSwapPlanSchema = z.strictObject({
  planId: nonEmpty,
  title: nonEmpty,
  direction: assistantGoalTagSchema,
  mutuallyExclusiveGroup: z.string().nullable(),
  cuts: z.array(assistantSwapQuantityItemSchema).min(1),
  adds: z.array(assistantSwapQuantityItemSchema).min(1),
  planRationale: nonEmpty,
  planRationaleSegments: z.array(richTextSegmentSchema),
  caveats: z.array(nonEmpty),
  deterministicDelta: assistantDeterministicDeltaSchema,
  validation: assistantValidationResultSchema,
});
export type AssistantSwapPlan = z.infer<typeof assistantSwapPlanSchema>;

export const assistantProposalSetSchema = z.strictObject({
  schemaVersion: z.literal("AssistantProposalSet@1"),
  proposalSetId: nonEmpty,
  outcome: z.enum(["proposals-ready", "needs-clarification", "no-candidates", "out-of-coverage"]),
  responseLang: nonEmpty,
  baseAnalysisDeckKey: sha256Schema,
  currentAnalysisDeckKey: sha256Schema.optional(),
  analysisStale: z.boolean().optional(),
  baseSnapshotHash: sha256Schema,
  analysisRunId: nonEmpty,
  assistantPackHash: sha256Schema,
  cardDataVersion: nonEmpty,
  commanderPolicyVersion: nonEmpty,
  bracketPolicyVersion: nonEmpty,
  requestHash: sha256Schema,
  poolHash: sha256Schema.nullable(),
  workflowVersion: nonEmpty,
  executionKind: z.enum(["provider-api", "deterministic-mock", "authorized-dev-subagent"]),
  privacyVerifiedZeroLeaks: z.literal(true),
  overview: nonEmpty,
  overviewSegments: z.array(richTextSegmentSchema),
  clarifyingQuestions: z.array(nonEmpty),
  noCandidateReason: z.string().nullable(),
  coverageNote: z.string().nullable(),
  recommendedCuts: z.array(assistantRecommendedCutSchema),
  recommendedAdds: z.array(assistantRecommendedAddSchema),
  swapPlans: z.array(assistantSwapPlanSchema),
  cardPreviews: z.record(z.string(), localizedCardPreviewSchema),
  createdAt: nonEmpty,
});
export type AssistantProposalSet = z.infer<typeof assistantProposalSetSchema>;

// ──────────────────────────────────────────────────────────────────────────────
// V2 Conversational Advisor & Deck Decision Dossier Contracts
// ──────────────────────────────────────────────────────────────────────────────

export const assistantReasoningEffortSchema = z.enum(["none", "low", "medium", "high", "max"]);
export type AssistantReasoningEffort = z.infer<typeof assistantReasoningEffortSchema>;

export type AssistantReasoningProfile = {
  chat?: AssistantReasoningEffort;
  searchPlan?: AssistantReasoningEffort;
  proposal?: AssistantReasoningEffort;
};

export const dossierProtectedReasonSchema = z.enum([
  "commander",
  "user-keep",
  "pet-card",
  "meta-tech",
]);
export type DossierProtectedReason = z.infer<typeof dossierProtectedReasonSchema>;

export const dossierRejectionScopeSchema = z.enum(["add-rejected", "cut-rejected"]);
export type DossierRejectionScope = z.infer<typeof dossierRejectionScopeSchema>;

export const dossierRejectionReasonSchema = z.enum([
  "budget",
  "off-theme",
  "power-too-high",
  "power-too-low",
  "user-likes-current",
  "meta-need",
  "other",
]);
export type DossierRejectionReason = z.infer<typeof dossierRejectionReasonSchema>;

export const dossierProtectedCardSchema = z.strictObject({
  oracleId: nonEmpty,
  name: nonEmpty,
  reason: dossierProtectedReasonSchema,
  note: z.string().trim().max(240).optional(),
  confirmedAt: nonEmpty,
});
export type DossierProtectedCard = z.infer<typeof dossierProtectedCardSchema>;

export const dossierRejectedCardSchema = z.strictObject({
  oracleId: nonEmpty,
  name: nonEmpty,
  scope: dossierRejectionScopeSchema,
  reasonCode: dossierRejectionReasonSchema,
  reasonDetail: z.string().trim().max(240).optional(),
  rejectedAt: nonEmpty,
});
export type DossierRejectedCard = z.infer<typeof dossierRejectedCardSchema>;

export const dossierOpenQuestionSchema = z.strictObject({
  id: nonEmpty.max(80),
  topic: z.enum(["bracket", "budget", "theme", "suspect-card", "meta", "other"]),
  question: z.string().trim().min(1).max(260),
  targetOracleId: nonEmpty.optional(),
  status: z.enum(["open", "answered", "dismissed"]),
  answerSummary: z.string().trim().max(260).optional(),
  createdAt: nonEmpty,
  updatedAt: nonEmpty,
});
export type DossierOpenQuestion = z.infer<typeof dossierOpenQuestionSchema>;

export const dossierAppliedVersionEntrySchema = z.strictObject({
  versionId: nonEmpty,
  label: nonEmpty,
  cuts: z.array(assistantSwapQuantityItemSchema),
  adds: z.array(assistantSwapQuantityItemSchema),
  analysisRunIdAtApply: nonEmpty,
  appliedAt: nonEmpty,
});
export type DossierAppliedVersionEntry = z.infer<typeof dossierAppliedVersionEntrySchema>;

export const deckDecisionDossierSchema = z.strictObject({
  schemaVersion: z.literal("DeckDecisionDossier@1"),
  deckId: nonEmpty.max(120),
  targetBracket: z
    .strictObject({
      bracket: z.number().int().min(1).max(5),
      note: z.string().trim().max(240).optional(),
      confirmedAt: nonEmpty,
    })
    .optional(),
  primaryGoals: z.array(assistantGoalTagSchema).max(6).default([]),
  budget: assistantBudgetConstraintSchema.optional(),
  banCategories: z.array(assistantBanCategorySchema).max(5).default([]),
  preservedThemes: z.array(z.string().trim().min(1).max(120)).max(12).default([]),
  protectedCards: z.array(dossierProtectedCardSchema).max(100).default([]),
  rejectedCards: z.array(dossierRejectedCardSchema).max(150).default([]),
  openQuestions: z.array(dossierOpenQuestionSchema).max(24).default([]),
  appliedVersionChain: z.array(dossierAppliedVersionEntrySchema).max(30).default([]),
  rollingSummary: z.string().max(2500).default(""),
  updatedAt: nonEmpty,
});
export type DeckDecisionDossier = z.infer<typeof deckDecisionDossierSchema>;

const dossierPatchReasonInputSchema = z.preprocess((v) => {
  if (typeof v !== "string") return v;
  const k = v.trim().toLowerCase().replace(/[\s_]+/g, "-");
  if (k === "too-expensive" || k === "expensive" || k === "price") return "budget";
  if (k === "too-strong" || k === "power" || k === "high-power") return "power-too-high";
  if (k === "too-weak" || k === "low-power") return "power-too-low";
  if (k === "pet-card" || k === "like" || k === "keep") return "user-likes-current";
  if (k === "meta" || k === "meta-tech") return "meta-need";
  return k;
}, dossierRejectionReasonSchema);

export const advisorTurnMetadataSchema = z.object({
  nextAction: z.preprocess(
    (v) => (v === "reply-only" || v === "invoke-proposal" || v === "search-cards" ? v : "reply-only"),
    z.enum(["reply-only", "invoke-proposal", "search-cards"]),
  ),
  inferredGoal: optNullish(assistantGoalTagInputSchema),
  /** Optional 1-2 lightweight deterministic local DB lookups when player asks for card recommendations in chat. */
  quickSearchQueries: optNullish(z.array(assistantCandidateSubQuerySchema).max(2)),
  dossierPatch: optNullish(
    z.strictObject({
      targetBracket: optNullish(
        z.strictObject({
          bracket: z.number().int().min(1).max(5),
          note: optNullish(z.string().trim().max(240)),
        }),
      ),
      primaryGoals: optNullish(z.array(assistantGoalTagInputSchema).max(4)),
      budget: optNullish(
        z.strictObject({
          maxTotalAddedUsd: optNullish(z.number().finite().positive().max(100_000)),
          maxPerCardUsd: optNullish(z.number().finite().positive().max(100_000)),
          clear: optNullish(z.boolean()),
        }),
      ),
      addBanCategories: optNullish(z.array(assistantBanCategorySchema).max(5)),
      addPreservedThemes: optNullish(z.array(z.string().trim().min(1).max(120)).max(6)),
      addProtectedCards: optNullish(
        z
          .array(
            z.strictObject({
              refOrName: nonEmpty.max(160),
              reason: z.preprocess(
                (v) => (v === null || v === undefined || v === "" ? "user-keep" : v),
                dossierProtectedReasonSchema,
              ),
              note: optNullish(z.string().trim().max(240)),
            }),
          )
          .max(10),
      ),
      addRejectedCards: optNullish(
        z
          .array(
            z.strictObject({
              refOrName: nonEmpty.max(160),
              scope: z.preprocess(
                (v) => (v === null || v === undefined || v === "" ? "add-rejected" : v),
                dossierRejectionScopeSchema,
              ),
              reasonCode: z.preprocess(
                (v) => (v === null || v === undefined || v === "" ? "other" : v),
                dossierPatchReasonInputSchema,
              ),
              reasonDetail: optNullish(z.string().trim().max(240)),
            }),
          )
          .max(10),
      ),
      addOpenQuestions: optNullish(
        z
          .array(
            z.strictObject({
              topic: z.preprocess(
                (v) => (v === null || v === undefined || v === "" ? "other" : v),
                z.enum(["bracket", "budget", "theme", "suspect-card", "meta", "other"]),
              ),
              question: z.string().trim().min(1).max(260),
              targetRefOrName: optNullish(nonEmpty.max(160)),
            }),
          )
          .max(4),
      ),
      resolveOpenQuestionTopics: optNullish(
        z
          .array(
            z.strictObject({
              topic: z.enum(["bracket", "budget", "theme", "suspect-card", "meta", "other"]),
              answerSummary: z.string().trim().min(1).max(260),
            }),
          )
          .max(6),
      ),
    }),
  ),
});
export type AdvisorTurnMetadata = z.infer<typeof advisorTurnMetadataSchema>;

export const assistantChatRequestSchema = z.strictObject({
  schemaVersion: z.literal("AssistantChatRequest@1"),
  deckId: nonEmpty.max(120),
  analysisRunId: nonEmpty.max(120),
  deckName: z.string().trim().min(1).max(200),
  commanders: z.array(assistantDeckEntryInputSchema).min(1).max(2),
  mainboard: z.array(assistantDeckEntryInputSchema).min(1).max(250),
  maybeboard: z.array(assistantDeckEntryInputSchema).max(300).optional(),
  companions: z.array(assistantDeckEntryInputSchema).max(2).optional(),
  userMessage: z.string().trim().max(2500).default(""),
  primaryGoal: assistantGoalTagSchema.optional(),
  secondaryGoals: z.array(assistantGoalTagSchema).max(3).optional(),
  mode: z.enum(["auto", "chat-only", "force-proposal"]).default("auto"),
  dossier: deckDecisionDossierSchema.optional(),
  recentTurns: z.array(assistantConversationTurnSchema).max(20).default([]),
  cachedCandidatePool: assistantCandidatePoolSchema.optional(),
  keepOracleIds: z.array(nonEmpty).max(100).optional(),
  banOracleIds: z.array(nonEmpty).max(200).optional(),
  banCategories: z.array(assistantBanCategorySchema).max(5).optional(),
  requestedCutNames: z.array(z.string().trim().min(1).max(200)).max(20).optional(),
  requestedAddNames: z.array(z.string().trim().min(1).max(200)).max(20).optional(),
  budget: assistantBudgetConstraintSchema.optional(),
  maxSwapPlans: z.number().int().min(1).max(5).default(4),
  maxTotalSwappedCards: z.number().int().min(1).max(20).default(10),
  preferMaybeboard: z.boolean().default(false),
  preferredLangOverride: z.string().trim().min(2).max(8).optional(),
  allowStaleAnalysis: z.boolean().default(true),
});
export type AssistantChatRequest = z.infer<typeof assistantChatRequestSchema>;

export const assistantChatTurnTelemetrySchema = z.strictObject({
  llmCalls: z.number().int().nonnegative(),
  reusedCachedPool: z.boolean(),
  skippedSearchPlan: z.boolean(),
  durationMs: z.number().int().nonnegative(),
  ttftMs: z.number().int().nonnegative().nullable(),
  chatTokens: z
    .strictObject({
      input: z.number().int().nonnegative(),
      output: z.number().int().nonnegative(),
      reasoning: z.number().int().nonnegative().optional(),
      cachedInput: z.number().int().nonnegative().optional(),
    })
    .optional(),
  searchPlanTokens: z
    .strictObject({
      input: z.number().int().nonnegative(),
      output: z.number().int().nonnegative(),
      reasoning: z.number().int().nonnegative().optional(),
      cachedInput: z.number().int().nonnegative().optional(),
    })
    .optional(),
  proposalTokens: z
    .strictObject({
      input: z.number().int().nonnegative(),
      output: z.number().int().nonnegative(),
      reasoning: z.number().int().nonnegative().optional(),
      cachedInput: z.number().int().nonnegative().optional(),
    })
    .optional(),
});
export type AssistantChatTurnTelemetry = z.infer<typeof assistantChatTurnTelemetrySchema>;

export const assistantChatTurnResultSchema = z.strictObject({
  schemaVersion: z.literal("AssistantChatTurnResult@1"),
  turnId: nonEmpty,
  route: z.enum(["conversational", "proposal-direct", "chat-then-proposal"]),
  responseLang: nonEmpty,
  replyText: z.string(),
  replySegments: z.array(richTextSegmentSchema),
  cardPreviews: z.record(z.string(), localizedCardPreviewSchema),
  dossier: deckDecisionDossierSchema,
  proposalSet: assistantProposalSetSchema.nullable(),
  candidatePool: assistantCandidatePoolSchema.nullable(),
  baseAnalysisDeckKey: sha256Schema,
  currentAnalysisDeckKey: sha256Schema,
  analysisStale: z.boolean(),
  executionKind: z.enum(["provider-api", "deterministic-mock", "authorized-dev-subagent"]),
  privacyVerifiedZeroLeaks: z.literal(true),
  telemetry: assistantChatTurnTelemetrySchema,
  createdAt: nonEmpty,
});
export type AssistantChatTurnResult = z.infer<typeof assistantChatTurnResultSchema>;
