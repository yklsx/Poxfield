import { z } from "zod";
import type { CardFactProfile } from "@/lib/workflow/contracts";
import type { RoleAwareBasicHandoff as BasicAnalysisHandoffV7 } from "../../01-basic-analysis/basic-v2";
import { getCurveDisplayCost } from "../../01-basic-analysis/mana-v2";

export const SYNERGY_BASE_SCORE_POLICY_V1 = Object.freeze({
  schemaVersion: "SynergyBaseScorePolicy@1" as const,
  version: "1.0.0" as const,
  visibility: "internal" as const,
  scaleDomain: "(0, 1.0]" as const,
  normalizationAnchorRaw: 2.15,
  convexityExponent: 1.6,
  minScoreFloor: 0.005,
  reliabilityWeights: Object.freeze({
    unconditional: 1.0,
    conditional: 0.88,
    contested: 0.55,
  }),
  commanderBoost: Object.freeze({
    singleCommander: 1.28,
    partnerSingle: 1.14,
    partnerBoth: 1.28,
    none: 1.0,
  }),
  combatGateDiscount: 0.62,
  narrowScopeDiscount: 0.85,
  bothRepeatableLoopBonus: 1.1,
  antiSynergyBasePenalties: Object.freeze({
    "stax-self-conflict": 0.75,
    "symmetric-wipe-exposure": 0.45,
    "shared-graveyard-card": 0.25,
    commanderTargetMultiplier: 1.3,
  }),
});

export type SynergyBaseScorePolicy = typeof SYNERGY_BASE_SCORE_POLICY_V1;

export const synergyScoreBreakdownSchema = z.strictObject({
  visibility: z.literal("internal"),
  payoffTag: z.string().min(1),
  payoffWeight: z.number().nonnegative(),
  repeatabilityWeight: z.number().nonnegative(),
  difficultyWeight: z.number().nonnegative(),
  fromKind: z.string().min(1),
  toKind: z.string().min(1),
  commanderBoost: z.number().positive(),
  combatGateApplied: z.boolean(),
});

export type SynergyScoreBreakdown = z.infer<typeof synergyScoreBreakdownSchema>;

type ScoreableRelation = {
  family: string;
  polarity: "synergy" | "anti-synergy";
  reliabilityTier: "unconditional" | "conditional" | "contested";
  from: { oracleId: string; definitionId: string | null; pointer: string };
  to: { oracleId: string; definitionId: string | null; pointer: string };
  conditions: string[];
};

const SELF_ETB_RX =
  /\b(?:[a-z][a-z\s'-]{1,24}\s+—\s+)?when(?:ever)?\s+(?:this\s+(?:artifact|creature|enchantment|land|permanent|planeswalker|battle|aura|saga|equipment)|~|[A-Z][^.,\n]{0,40}?)\s+enters\b/i;

const COMBAT_DAMAGE_GATE_RX =
  /\bwhenever\b[^.\n,]*\bdeals?\s+combat\s+damage\s+to\s+a\s+(?:player|planeswalker)\b/i;

const DOWNSIDE_ENTRY_COST_RX =
  /\bif\s+(?:this\s+[a-z]+|~)\s+would\s+enter\b[^.\n]*\b(?:discard|sacrifice|exile|pay)\b[^.\n]*\binstead\b/i;

function round4(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 10_000) / 10_000;
}

function getCardFullText(fact: CardFactProfile): string {
  return fact.faces.map((f) => f.oracleText ?? "").join("\n");
}

type AbilityObj = {
  kind?: string;
  events?: Array<{ kind?: string; statement?: string }>;
  instructions?: Array<{ operation?: string; statement?: string }>;
  costs?: Array<{ kind?: string; statement?: string }>;
};

function getAbilityObj(
  capByOracle: ReadonlyMap<
    string,
    BasicAnalysisHandoffV7["intrinsicCapabilities"]["cards"][number]
  >,
  oracleId: string,
  definitionId: string | null,
): AbilityObj | null {
  if (!definitionId) return null;
  const capCard = capByOracle.get(oracleId);
  if (!capCard) return null;
  const abEntry = capCard.abilities.find((a) => a.definitionId === definitionId);
  if (!abEntry) return null;
  const idx = Number(abEntry.pointer.split("/").at(-1));
  const abilities = (capCard.profile as { abilities?: AbilityObj[] } | undefined)?.abilities;
  return abilities?.[idx] ?? null;
}

function getAbilityLocalText(ab: AbilityObj | null, fallbackFact: CardFactProfile): string {
  if (!ab) return getCardFullText(fallbackFact);
  const parts: string[] = [];
  for (const e of ab.events ?? []) if (e.statement) parts.push(e.statement);
  for (const c of ab.costs ?? []) if (c.statement) parts.push(c.statement);
  for (const i of ab.instructions ?? []) if (i.statement) parts.push(i.statement);
  return parts.length > 0 ? parts.join(" ") : getCardFullText(fallbackFact);
}

/** True iff the card/ability produces >=2 mana or scaling X mana (Baldur's Gate, Urza's Tower, Nykthos, Sol Ring, etc.). */
export function isMultiManaProducerFact(fact: CardFactProfile): boolean {
  const txt = getCardFullText(fact);
  return (
    /\badd\b[^.\n]*\b(?:for each|equal to|two mana|three mana|twice that much|additional|x mana)\b/i.test(
      txt,
    ) ||
    /\bwhere x is the number of\b/i.test(txt) ||
    /add\s+(?:\{[WUBRGC]\}\s*){2,}/i.test(txt)
  );
}

/**
 * Axis 1: Concrete MTG Payoff Magnitude (strictly inspecting the participating ability first,
 * preventing unrelated abilities on the same card from leaking repeatability or multiplier status).
 */
function evaluatePayoffAxis(params: {
  family: string;
  fromFact: CardFactProfile;
  toFact: CardFactProfile;
  fromAb: AbilityObj | null;
  toAb: AbilityObj | null;
  fromAbRepeatableRole: boolean;
  toRoles: ReadonlyArray<BasicAnalysisHandoffV7["capabilityFeatures"]["roles"][number]>;
}): { w: number; tag: string; narrowScope: boolean } {
  const { family, fromFact, toFact, fromAb, toAb, fromAbRepeatableRole, toRoles } = params;
  const fromLocalText = getAbilityLocalText(fromAb, fromFact);
  const fromCardText = getCardFullText(fromFact);
  const toLocalText = getAbilityLocalText(toAb, toFact);
  const toCardText = getCardFullText(toFact);
  const toInstText = toAb
    ? (toAb.instructions ?? []).map((i) => i.statement ?? "").join(" ") || toLocalText
    : toCardText;
  const fromTypes = fromFact.faces[0]?.cardTypes ?? [];
  const toTypes = toFact.faces[0]?.cardTypes ?? [];

  // 1. Trigger / Activation / Counter / Token Multipliers
  if (family === "trigger-or-activation-multiplier" || family === "multiplier-synergy") {
    const narrowScope =
      /\bchoose a planeswalker type\b|\bcopy the next\b/i.test(fromLocalText) ||
      /\bchoose a planeswalker type\b|\bcopy the next\b/i.test(fromCardText);
    // Align with CS Step 5.3: replacement ("instead") doublers carry the highest baseline weight.
    const insteadBoost =
      /\binstead\b/i.test(`${fromLocalText} ${fromCardText}`) &&
      !DOWNSIDE_ENTRY_COST_RX.test(fromCardText)
        ? 1.15
        : 1.0;

    if (toTypes.includes("Land")) {
      return { w: 0.55 * insteadBoost, tag: "mult-land-etb", narrowScope };
    }
    if (toTypes.includes("Planeswalker")) {
      const pwHigh =
        toFact.manaValue >= 5 || /\bemblem\b|\bextra turn\b|\beach opponent\b/i.test(toCardText);
      return { w: (pwHigh ? 1.62 : 1.44) * insteadBoost, tag: "mult-planeswalker", narrowScope };
    }
    if (
      /\breturn\b[^.\n]*\bfrom\b[^.\n]*\bgraveyard\b|\binitiative\b|\bventure\b|\bexile\b[^.\n]*\b(?:up to|each|target)\b|\bcreate\b[^.\n]*\btoken|\bsearch your library\b/i.test(
        toInstText,
      )
    ) {
      return { w: 1.62 * insteadBoost, tag: "mult-high-etb", narrowScope };
    }
    if (/\bdraw a card\b|\bscry\b|\bsurveil\b|\bgain \d+ life\b/i.test(toInstText)) {
      return { w: 0.95 * insteadBoost, tag: "mult-cantrip-etb", narrowScope };
    }
    return { w: 1.32 * insteadBoost, tag: "mult-standard", narrowScope };
  }

  // 2. Copy / Cheat-into-Battlefield / Flicker
  if (family === "copy-enter" || family === "flicker-etb-synergy" || family === "copy-recovery") {
    if (toTypes.includes("Land")) {
      return { w: 0.65, tag: "cheat-or-flicker-land", narrowScope: false };
    }
    if (
      family === "flicker-etb-synergy" &&
      fromTypes.includes("Land") &&
      /\bwhen\b[^.\n]*\benters\b[^.\n]*\breturn a land you control\b/i.test(fromCardText)
    ) {
      return { w: 0.62, tag: "oneshot-bounce-land", narrowScope: false };
    }
    if (toTypes.includes("Planeswalker")) {
      const pwHigh =
        toFact.manaValue >= 5 ||
        /\bemblem\b|\bcreate\b[^.\n]*three\b|\beach opponent\b/i.test(toCardText);
      return {
        w: pwHigh ? 1.48 : 1.2,
        tag: pwHigh ? "flicker-high-pw" : "flicker-std-pw",
        narrowScope: false,
      };
    }
    const hasRepeatableEngine =
      toRoles.some(
        (r) =>
          r.repeatable &&
          (r.role === "draw-selection" ||
            r.role === "mana-acceleration" ||
            r.role === "recursion" ||
            r.role === "tutor"),
      ) ||
      /\bwhenever\b[^.\n]*\benters\b|\bwhenever you cast\b|\bconstellation\b|\bcreatures you control get\b|\bopponents control get -\d+\/-\d+\b|\bmana\b[^.\n]*\badditional\b/i.test(
        toCardText,
      );
    const hasMultiTargetOrBoardImpact =
      /\bfor each opponent\b|\beach opponent\b|\breturn\b[^.\n]*\bgraveyard\b[^.\n]*\bbattlefield\b|\bexile\b[^.\n]*\bfor each\b|\bcreate\b[^.\n]*(?:two|three|x|4\/4|5\/5)\b|\binitiative\b|\bventure\b|\bdouble\b|\btwice\b/i.test(
        toCardText,
      );
    const isSmallOneShotCantrip =
      !hasRepeatableEngine &&
      !hasMultiTargetOrBoardImpact &&
      toFact.manaValue <= 3 &&
      /\bdraw a card\b|\bsearch your library for a basic land\b|\bscry\b|\bsurveil\b|\bgain \d+ life\b/i.test(
        toCardText,
      );

    if (hasRepeatableEngine || hasMultiTargetOrBoardImpact) {
      const cheatScale = toFact.manaValue >= 5 ? 1.6 : toFact.manaValue >= 4 ? 1.46 : 1.34;
      return { w: cheatScale, tag: "cheat-high-engine", narrowScope: false };
    }
    if (isSmallOneShotCantrip) {
      return { w: 0.62, tag: "cheat-small-cantrip", narrowScope: false };
    }
    return { w: toFact.manaValue >= 5 ? 1.3 : 1.05, tag: "cheat-standard", narrowScope: false };
  }

  // 3. Untap-Ramp Synergy (only net-positive ramp reaches scoring after S-21 filter)
  if (family === "untap-ramp-synergy") {
    return isMultiManaProducerFact(toFact)
      ? { w: 1.6, tag: "untap-explosive-mana", narrowScope: false }
      : { w: 0.88, tag: "untap-free-ramp", narrowScope: false };
  }

  // 4. Graveyard Zone Supply
  if (family === "zone-supply") {
    const isTargetedTutorToGy = /\bsearch your library\b[^.\n]*\bgraveyard\b/i.test(fromCardText);
    const isHandDump =
      /\bdiscard your hand\b/i.test(fromLocalText) || /\bdiscard your hand\b/i.test(fromCardText);
    const isOneShotSelfDiscard =
      /\b(?:cycling|channel|bloodrush|reinforce)\b/i.test(fromCardText) ||
      /\bdiscard this card\b/i.test(fromLocalText) ||
      DOWNSIDE_ENTRY_COST_RX.test(fromLocalText) ||
      (/\bwhen\b[^.\n]*\benters\b[^.\n]*\b(?:discard|mill|surveil)\b/i.test(fromLocalText) &&
        !/\bwhenever\b|\bupkeep\b|:\s*/i.test(fromLocalText));
    const isOneShotSurveilLand = fromTypes.includes("Land") && /\bsurveil 1\b/i.test(fromCardText);
    const isRepeatableGyEngine =
      !isOneShotSelfDiscard &&
      !isOneShotSurveilLand &&
      !isHandDump &&
      (fromAbRepeatableRole ||
        (/\bdiscard a (?:card|creature card)\b[^.\n]*:/i.test(fromCardText) &&
          !/\{T\}/.test(fromCardText)) ||
        /\bat the beginning of your upkeep\b[^.\n]*\bmill\b/i.test(fromCardText) ||
        /\bwhenever\b[^.\n]*\b(?:mill|discard)\b/i.test(fromLocalText));
    const toIsBreachOrReanimator =
      /\bescape\b|\breturn\b[^.\n]*\bgraveyard\b[^.\n]*\bbattlefield\b|\bventure\b|\bdelirium\b/i.test(
        toCardText,
      );

    if (isTargetedTutorToGy && toIsBreachOrReanimator)
      return { w: 1.56, tag: "gy-tutor-to-reanimator", narrowScope: false };
    if (isHandDump && toIsBreachOrReanimator)
      return { w: 1.58, tag: "hand-dump-to-gy-engine", narrowScope: false };
    if (isRepeatableGyEngine && toIsBreachOrReanimator)
      return { w: 1.5, tag: "repeatable-gy-engine", narrowScope: false };
    if (isOneShotSurveilLand) return { w: 0.52, tag: "oneshot-surveil-land", narrowScope: false };
    if (isOneShotSelfDiscard)
      return {
        w: toIsBreachOrReanimator ? 0.82 : 0.62,
        tag: "oneshot-self-discard",
        narrowScope: false,
      };
    return {
      w: toIsBreachOrReanimator ? 1.12 : 0.86,
      tag: "zone-supply-standard",
      narrowScope: false,
    };
  }

  // 5. Counter Synergy (Proliferate / Doubling / Loyalty)
  if (family === "counter-synergy") {
    const isCounterDoubler = /\bdouble the number of\b|\btwice that many\b/i.test(fromCardText);
    const isRepeatableProliferate =
      /\bwhenever\b[^.\n]*\bproliferate\b|:\s*[^.\n]*\bproliferate\b/i.test(fromCardText);
    const toIsHighImpactPw =
      toTypes.includes("Planeswalker") &&
      (toFact.manaValue >= 5 || /\bemblem\b|\beach opponent\b|\bthree\b/i.test(toCardText));
    if (isCounterDoubler)
      return { w: toIsHighImpactPw ? 1.65 : 1.48, tag: "counter-doubler", narrowScope: false };
    if (isRepeatableProliferate)
      return {
        w: toIsHighImpactPw ? 1.32 : 1.08,
        tag: "repeatable-proliferate",
        narrowScope: false,
      };
    return { w: toIsHighImpactPw ? 1.1 : 0.86, tag: "counter-standard", narrowScope: false };
  }

  // 6. Flash / Topdeck Synergy
  if (family === "flash-or-topdeck-synergy") {
    const isFlashUnlock =
      /\bas though they had flash\b/i.test(fromCardText) &&
      (/\bexile the top card\b|\bput that card into your hand at the beginning of the next end step\b|\bdraw\b/i.test(
        toCardText,
      ) ||
        toFact.manaValue <= 3);
    const isTopdeckTutorToDraw = /\bsearch your library\b[^.\n]*\bon top of\b/i.test(fromCardText);
    if (isFlashUnlock) return { w: 1.56, tag: "flash-unlock-payoff", narrowScope: false };
    if (isTopdeckTutorToDraw) return { w: 1.3, tag: "topdeck-tutor-to-draw", narrowScope: false };
    return { w: 0.98, tag: "flash-topdeck-std", narrowScope: false };
  }

  // 7. Opponent-Action Enabler
  if (family === "opponent-action-enabler") {
    const isOppAgentLock = /\bcontrol\b[^.\n]*\bwhile\b[^.\n]*\bsearching\b/i.test(toCardText);
    const isMassWheelOrPunish =
      /\bdiscard\b[^.\n]*\bdraw\b|\beach player draws\b|\bdeals? 1 damage\b|\bamass\b/i.test(
        `${fromCardText} ${toCardText}`,
      );
    if (isOppAgentLock) return { w: 1.56, tag: "opp-search-theft", narrowScope: false };
    if (isMassWheelOrPunish) return { w: 1.28, tag: "opp-draw-punish", narrowScope: false };
    return { w: 0.98, tag: "opp-action-std", narrowScope: false };
  }

  // 8. Core Theme Cast / Enter Triggers
  if (family === "cast-trigger" || family === "enter-trigger") {
    const drawsCards = /\bdraw a card\b|\bdraw two cards\b|\bdraw cards\b/i.test(toInstText);
    const makesManaOrTokens = /\bcreate\b[^.\n]*\b(?:token|treasure)\b|\badd\b[^.\n]*\{/i.test(
      toInstText,
    );
    const boardControlOrDungeon =
      /\bventure\b|\bopponents control get -\d+\/-\d+\b|\bdestroy\b|\bexile\b|\bproliferate\b/i.test(
        toInstText,
      );
    if (drawsCards || boardControlOrDungeon)
      return { w: 1.08, tag: "theme-draw-or-control-engine", narrowScope: false };
    if (makesManaOrTokens)
      return { w: 0.94, tag: "theme-mana-or-token-engine", narrowScope: false };
    return { w: 0.45, tag: "theme-minor-trigger", narrowScope: false };
  }

  // 9. Entry Replacement (untapping tapped lands)
  if (family === "entry-replacement") {
    return { w: 0.92, tag: "untap-tapped-land", narrowScope: false };
  }

  // 10. Token / Sacrifice / Dies / Landfall / Draw-Replacement
  if (
    family === "token-to-sacrifice" ||
    family === "dies-trigger" ||
    family === "token-to-payoff" ||
    family === "draw-replacement" ||
    family === "landfall-supply" ||
    family === "draw-or-life-payoff"
  ) {
    // D2: Suppress one-shot additional-cost sacrifice fodder (e.g., 7-MV Vile Mutilator "As an additional cost to cast... sacrifice")
    // when the target is NOT a repeatable sacrifice outlet.
    const isOneShotAdditionalSacCost =
      family === "token-to-sacrifice" &&
      /\bas\s+an\s+additional\s+cost\s+to\s+cast\s+this\s+spell,\s+sacrifice\b/i.test(toCardText) &&
      !/\bsacrifice\s+[^.\n:]*:/i.test(toCardText);
    if (isOneShotAdditionalSacCost) {
      return { w: 0.32, tag: "oneshot-additional-cost-fodder", narrowScope: false };
    }
    const highPayoff =
      /\bdraw\b|\bsearch your library\b|\breturn\b[^.\n]*\bgraveyard\b|\badd\b[^.\n]*\{|\bcreate\b/i.test(
        toInstText,
      );
    return { w: highPayoff ? 1.08 : 0.84, tag: `${family}-payoff`, narrowScope: false };
  }

  // 11. Cost Reduction / Count Support / Payment Fodder
  if (family === "cost-reduction-synergy")
    return { w: 0.65, tag: "cost-reduction", narrowScope: false };
  if (family === "count-support") {
    const isWinconOrBigMana =
      /\bwin the game\b|\badd\b[^.\n]*\bequal to\b|\bwhere x is the number of\b/i.test(toCardText);
    return {
      w: isWinconOrBigMana ? 0.82 : 0.4,
      tag: isWinconOrBigMana ? "count-win-or-bigmana" : "count-minor",
      narrowScope: false,
    };
  }
  if (family === "payment-support") {
    const isHighMvOneShotAdditionalCost =
      toFact.manaValue >= 5 &&
      /\bas\s+an\s+additional\s+cost\s+to\s+cast\s+this\s+spell,\s+sacrifice\b/i.test(toCardText) &&
      !/\bsacrifice\s+[^.\n:]*:/i.test(toCardText);
    if (isHighMvOneShotAdditionalCost) {
      return { w: 0.22, tag: "oneshot-additional-cost-fodder", narrowScope: false };
    }
    return { w: fromFact.manaValue >= 5 ? 0.3 : 0.42, tag: "payment-fodder", narrowScope: false };
  }

  return { w: 0.85, tag: "default", narrowScope: false };
}

/**
 * Axis 2: Ability-Level Repeatability & Persistence
 * Never confuses a downside self-replacement entry cost (e.g. Mox Diamond) with a positive multiplier!
 */
function evaluateEndpointPersistence(
  fact: CardFactProfile,
  ab: AbilityObj | null,
): { kind: string; w: number; isLand: boolean; isRepeatable: boolean; hasCombatGate: boolean } {
  const frontTypes = fact.faces[0]?.cardTypes ?? [];
  const isInstantOrSorcery = frontTypes.includes("Instant") || frontTypes.includes("Sorcery");
  const isPlaneswalker = frontTypes.includes("Planeswalker");
  const isLand = frontTypes.includes("Land") && !isInstantOrSorcery;

  if (isInstantOrSorcery) {
    return {
      kind: "one-shot-spell",
      w: 0.62,
      isLand: false,
      isRepeatable: false,
      hasCombatGate: false,
    };
  }

  if (ab) {
    const insts = ab.instructions ?? [];
    const events = ab.events ?? [];
    const localText = getAbilityLocalText(ab, fact);
    const hasCombatGate = COMBAT_DAMAGE_GATE_RX.test(localText);

    if (ab.kind === "static") {
      if (DOWNSIDE_ENTRY_COST_RX.test(localText)) {
        return {
          kind: "downside-entry-cost",
          w: 0.55,
          isLand,
          isRepeatable: false,
          hasCombatGate: false,
        };
      }
      const isPositiveMultiplier = insts.some(
        (ins) =>
          (ins.operation === "replacement-effect" &&
            !DOWNSIDE_ENTRY_COST_RX.test(ins.statement ?? "")) ||
          /\btwice\b|\badditional time\b|\badditional\b.*\btriggers?\b|\buntapped\b[^.\n]*\binstead\b/i.test(
            ins.statement ?? "",
          ),
      );
      if (isPositiveMultiplier) {
        return {
          kind: "positive-replacement",
          w: 1.24,
          isLand,
          isRepeatable: true,
          hasCombatGate: false,
        };
      }
      return { kind: "perm-static", w: 1.04, isLand, isRepeatable: true, hasCombatGate: false };
    }

    if (ab.kind === "triggered") {
      const evText = events.map((e) => e.statement ?? "").join(" ");
      const isSelfEtb =
        SELF_ETB_RX.test(evText) &&
        !/\banother\b|\ba\s+(?:creature|land|enchantment|artifact|permanent|planeswalker)\b/i.test(
          evText,
        );
      if (isSelfEtb) {
        return {
          kind: isLand ? "land-self-etb" : "perm-self-etb",
          w: isLand ? 0.58 : 0.76,
          isLand,
          isRepeatable: false,
          hasCombatGate: false,
        };
      }
      return {
        kind: "perm-repeatable-trigger",
        w: 1.08,
        isLand,
        isRepeatable: true,
        hasCombatGate,
      };
    }

    if (ab.kind === "activated") {
      const costs = ab.costs ?? [];
      const selfConsumes =
        costs.some((c) => c.kind === "sacrifice") &&
        /\bsacrifice (?:this|it|~)\b/i.test(getCardFullText(fact));
      if (selfConsumes) {
        return {
          kind: "perm-activated-oneshot",
          w: 0.76,
          isLand,
          isRepeatable: false,
          hasCombatGate: false,
        };
      }
      const hasTap = costs.some((c) => c.kind === "tap-source") || /\{T\}/i.test(localText);
      return hasTap
        ? { kind: "perm-activated-tap", w: 0.92, isLand, isRepeatable: true, hasCombatGate: false }
        : {
            kind: "perm-activated-repeatable",
            w: 1.12,
            isLand,
            isRepeatable: true,
            hasCombatGate: false,
          };
    }
  }

  if (isPlaneswalker)
    return {
      kind: "perm-planeswalker",
      w: 1.08,
      isLand: false,
      isRepeatable: true,
      hasCombatGate: false,
    };
  if (isLand)
    return { kind: "land", w: 0.85, isLand: true, isRepeatable: true, hasCombatGate: false };
  return { kind: "perm-card", w: 0.92, isLand: false, isRepeatable: false, hasCombatGate: false };
}

/**
 * Score all mechanism relations deterministically using the 3-axis model
 * (Payoff × Repeatability × Direction-Aware Difficulty) normalized cleanly onto `(0, 1.0]`.
 * All scores & breakdowns are strictly `internal` (never exposed directly in player UI/reports).
 */
export function scoreMechanismRelationsV2<T extends ScoreableRelation>(
  relations: readonly T[],
  basic: BasicAnalysisHandoffV7,
  policy: SynergyBaseScorePolicy = SYNERGY_BASE_SCORE_POLICY_V1,
): Array<
  T & {
    candidateScore?: number;
    candidatePenalty?: number;
    scoreBreakdown?: SynergyScoreBreakdown;
  }
> {
  const cmdIds = new Set(basic.snapshot.commanders.map((c) => c.oracleId));
  const isPartner = cmdIds.size >= 2;
  const factByOracle = new Map(basic.cardFacts.map((f) => [f.oracleId, f]));
  const manaByOracle = new Map(basic.manaAnalysis.cards.map((c) => [c.oracleId, c]));
  const capByOracle = new Map(basic.intrinsicCapabilities.cards.map((c) => [c.oracleId, c]));
  const rolesByOracle = new Map<string, BasicAnalysisHandoffV7["capabilityFeatures"]["roles"]>();
  for (const r of basic.capabilityFeatures.roles) {
    const arr = rolesByOracle.get(r.oracleId) ?? [];
    arr.push(r);
    rolesByOracle.set(r.oracleId, arr);
  }

  return relations.map((rel) => {
    const fromFact = factByOracle.get(rel.from.oracleId);
    const toFact = factByOracle.get(rel.to.oracleId);
    if (!fromFact || !toFact) return { ...rel };

    // Anti-synergy objective candidate severity (0, 1.0] (refined post-A-32 in Module 3)
    if (rel.polarity === "anti-synergy") {
      const base =
        rel.family === "stax-self-conflict"
          ? policy.antiSynergyBasePenalties["stax-self-conflict"]
          : rel.family === "symmetric-wipe-exposure"
            ? policy.antiSynergyBasePenalties["symmetric-wipe-exposure"]
            : policy.antiSynergyBasePenalties["shared-graveyard-card"];
      const cmdScale = cmdIds.has(rel.to.oracleId)
        ? policy.antiSynergyBasePenalties.commanderTargetMultiplier
        : 1.0;
      const relScale = policy.reliabilityWeights[rel.reliabilityTier];
      const candidatePenalty = round4(
        Math.max(policy.minScoreFloor, Math.min(1.0, base * cmdScale * relScale)),
      );
      return {
        ...rel,
        candidatePenalty,
      };
    }

    const fromAb = getAbilityObj(capByOracle, rel.from.oracleId, rel.from.definitionId);
    const toAb = getAbilityObj(capByOracle, rel.to.oracleId, rel.to.definitionId);
    const fromRoles = rolesByOracle.get(rel.from.oracleId) ?? [];
    const toRoles = rolesByOracle.get(rel.to.oracleId) ?? [];

    // Ability-scoped repeatability check (never let an unrelated ability on the same card leak repeatability!)
    const fromAbRepeatableRole =
      rel.from.definitionId !== null &&
      fromRoles.some((r) => r.definitionId === rel.from.definitionId && r.repeatable);

    // Axis 1: Payoff
    const payoff = evaluatePayoffAxis({
      family: rel.family,
      fromFact,
      toFact,
      fromAb,
      toAb,
      fromAbRepeatableRole,
      toRoles,
    });

    // Axis 2: Ability-Level Repeatability & Persistence
    const kFrom = evaluateEndpointPersistence(fromFact, fromAb);
    const kTo = evaluateEndpointPersistence(toFact, toAb);
    const bothRepeatableBonus =
      kFrom.isRepeatable && kTo.isRepeatable && !kFrom.isLand && !kTo.isLand
        ? policy.bothRepeatableLoopBonus
        : 1.0;
    const repeatabilityWeight = Math.pow(kTo.w, 0.6) * Math.pow(kFrom.w, 0.4) * bothRepeatableBonus;

    // Axis 3: Direction-Aware Assembly Difficulty + Reachability (uses CR 709.3a castable MV for Split/Room spells)
    const fromCastMv =
      manaByOracle.get(rel.from.oracleId)?.castableManaValue ??
      getCurveDisplayCost(fromFact).manaValue;
    const toCastMv =
      manaByOracle.get(rel.to.oracleId)?.castableManaValue ?? getCurveDisplayCost(toFact).manaValue;
    const isCheatFromGy =
      rel.family === "copy-enter" && /\bgraveyard\b/i.test(getCardFullText(fromFact));
    let effMv: number;
    if (isCheatFromGy) {
      effMv = fromCastMv;
    } else if (kFrom.isLand && kTo.isLand) {
      effMv = 3.0;
    } else if (kFrom.isLand) {
      effMv = toCastMv;
    } else if (kTo.isLand) {
      effMv = fromCastMv;
    } else {
      effMv = 0.6 * Math.max(fromCastMv, toCastMv) + 0.4 * ((fromCastMv + toCastMv) / 2);
    }

    const mvFactor = Math.max(0.45, Math.min(1.22, 1.0 + (3.0 - effMv) * 0.08));
    // D1: Multi-copy saturation factor (e.g., 22x Slime Against Humanity) reflects real deck-wide hit rate.
    const maxEndpointQty = Math.max(fromFact.quantity, toFact.quantity);
    const multiCopyFactor =
      maxEndpointQty > 1 ? Math.min(1.45, 1 + 0.14 * Math.log(maxEndpointQty)) : 1.0;
    const pFrom = manaByOracle.get(rel.from.oracleId)?.producerAwareOnCurve ?? 1.0;
    const pTo = manaByOracle.get(rel.to.oracleId)?.producerAwareOnCurve ?? 1.0;
    const geoOnCurve = isCheatFromGy
      ? Math.max(0.01, pFrom)
      : Math.sqrt(Math.max(0.01, pFrom) * Math.max(0.01, pTo));
    const castabilityFactor = 0.82 + 0.18 * geoOnCurve;

    const wRel = policy.reliabilityWeights[rel.reliabilityTier];
    const fromIsCmd = cmdIds.has(rel.from.oracleId);
    const toIsCmd = cmdIds.has(rel.to.oracleId);
    const commanderBoost =
      fromIsCmd && toIsCmd
        ? policy.commanderBoost.partnerBoth
        : fromIsCmd || toIsCmd
          ? isPartner
            ? policy.commanderBoost.partnerSingle
            : policy.commanderBoost.singleCommander
          : policy.commanderBoost.none;

    const combatGateApplied =
      kFrom.hasCombatGate ||
      (rel.family === "trigger-or-activation-multiplier" &&
        COMBAT_DAMAGE_GATE_RX.test(getCardFullText(fromFact)));
    const combatFactor = combatGateApplied ? policy.combatGateDiscount : 1.0;
    const scopeFactor = payoff.narrowScope ? policy.narrowScopeDiscount : 1.0;

    const difficultyWeight =
      mvFactor *
      multiCopyFactor *
      castabilityFactor *
      wRel *
      commanderBoost *
      combatFactor *
      scopeFactor;

    const raw = payoff.w * repeatabilityWeight * difficultyWeight;
    const normalized = Math.pow(raw / policy.normalizationAnchorRaw, policy.convexityExponent);
    const candidateScore = round4(Math.max(policy.minScoreFloor, Math.min(1.0, normalized)));

    return {
      ...rel,
      candidateScore,
      scoreBreakdown: {
        visibility: "internal" as const,
        payoffTag: payoff.tag,
        payoffWeight: round4(payoff.w),
        repeatabilityWeight: round4(repeatabilityWeight),
        difficultyWeight: round4(difficultyWeight),
        fromKind: kFrom.kind,
        toKind: kTo.kind,
        commanderBoost,
        combatGateApplied,
      },
    };
  });
}
