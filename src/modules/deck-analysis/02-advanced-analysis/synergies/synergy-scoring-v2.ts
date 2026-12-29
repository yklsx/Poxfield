import { z } from "zod";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import type { CardFactProfile } from "@/lib/workflow/contracts";
import type {
  ForgeCanonicalOpKind,
  ForgeCardIR,
  ForgeLoweredAbility,
  ForgeLoweredOperation,
  ForgeSelectorAst,
} from "@/modules/data-foundation/forge-compiler/contracts";
import type { RoleAwareBasicHandoff as BasicAnalysisHandoffV7 } from "../../01-basic-analysis/basic-v2";
import { getCurveDisplayCost } from "../../01-basic-analysis/mana-v2";

export const SPECIFICITY_DECAY_THRESHOLD = 25;

export type ForgeScoringDiagnostics = {
  combatGatedRelations: number;
  combatRegexFallbacks: number;
};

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
  event?: string;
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
 * Forge-native helpers (Stage 5). Only invoked when `forgeCardsByOracle` is passed;
 * legacy path remains byte-for-byte unchanged when `forgeCardsByOracle` is omitted.
 */
function flattenForgeOps(ops: readonly ForgeLoweredOperation[]): ForgeLoweredOperation[] {
  const out: ForgeLoweredOperation[] = [];
  for (const op of ops) {
    out.push(op);
    if (op.subOps && op.subOps.length > 0) {
      out.push(...flattenForgeOps(op.subOps));
    }
  }
  return out;
}

function isSelfOnlyForgeSelector(sel: ForgeSelectorAst | undefined): boolean {
  if (!sel || sel.anyOf.length === 0) return false;
  return sel.anyOf.every((b) =>
    b.allOf.some((p) => p.kind === "source-relation" && p.value === "source"),
  );
}

type ForgeCardAbilityIndex = {
  allAbilities: ForgeLoweredAbility[];
  byHash: Map<string, ForgeLoweredAbility>;
  cardOps: Set<ForgeCanonicalOpKind>;
};

function buildForgeCardAbilityIndex(ir: ForgeCardIR): ForgeCardAbilityIndex {
  const allAbilities: ForgeLoweredAbility[] = [];
  const byHash = new Map<string, ForgeLoweredAbility>();
  const cardOps = new Set<ForgeCanonicalOpKind>();
  for (const face of ir.faces) {
    for (const ab of face.abilities) {
      allAbilities.push(ab);
      const hashedId = `forge:${hash({ oracleId: ir.oracleId, abilityId: ab.abilityId, irHash: ir.irHash })}`;
      byHash.set(hashedId, ab);
      for (const op of flattenForgeOps(ab.operations)) {
        cardOps.add(op.op);
      }
    }
  }
  return { allAbilities, byHash, cardOps };
}

function forgeAbilityMatchesConditions(
  ab: ForgeLoweredAbility,
  condSet: ReadonlySet<string>,
): boolean {
  if (condSet.size === 0) return false;
  if (ab.trigger?.statement && condSet.has(ab.trigger.statement)) return true;
  if (ab.description && condSet.has(ab.description)) return true;
  for (const op of flattenForgeOps(ab.operations)) {
    if (op.statement && condSet.has(op.statement)) return true;
  }
  return false;
}

function resolveForgeAbility(params: {
  oracleId: string;
  definitionId: string | null;
  pointer: string;
  conditions: readonly string[];
  capByOracle: ReadonlyMap<
    string,
    BasicAnalysisHandoffV7["intrinsicCapabilities"]["cards"][number]
  >;
  forgeCardsByOracle: ReadonlyMap<string, ForgeCardIR>;
  indexCache: Map<string, ForgeCardAbilityIndex>;
}): { ir: ForgeCardIR | null; cardIndex: ForgeCardAbilityIndex | null; ab: ForgeLoweredAbility | null } {
  const { oracleId, definitionId, pointer, conditions, capByOracle, forgeCardsByOracle, indexCache } =
    params;
  const ir = forgeCardsByOracle.get(oracleId) ?? null;
  if (!ir) return { ir: null, cardIndex: null, ab: null };

  let cardIndex = indexCache.get(oracleId);
  if (!cardIndex) {
    cardIndex = buildForgeCardAbilityIndex(ir);
    indexCache.set(oracleId, cardIndex);
  }
  if (!definitionId) return { ir, cardIndex, ab: null };

  if (definitionId.startsWith("forge:")) {
    const exact = cardIndex.byHash.get(definitionId);
    if (exact) return { ir, cardIndex, ab: exact };
  }

  const allAbilities = cardIndex.allAbilities;
  if (allAbilities.length === 0) return { ir, cardIndex, ab: null };

  const ptrMatch = /^\/abilities\/(\d+)/.exec(pointer);
  let idx: number | null = ptrMatch ? Number(ptrMatch[1]) : null;
  if (idx === null) {
    const capCard = capByOracle.get(oracleId);
    const capEntry = capCard?.abilities.find((a) => a.definitionId === definitionId);
    if (capEntry) {
      const capPtrMatch = /^\/abilities\/(\d+)/.exec(capEntry.pointer);
      idx = capPtrMatch ? Number(capPtrMatch[1]) : capCard!.abilities.indexOf(capEntry);
    }
  }

  const wantsTrigger = /\/events\/\d+$/.test(pointer);
  const wantsCost = /\/costs\/\d+$/.test(pointer);
  const instMatch = /\/instructions\/(\d+)$/.exec(pointer);
  const matchesStructure = (ab: ForgeLoweredAbility): boolean => {
    if (wantsTrigger) return ab.kind === "triggered";
    if (wantsCost) return Boolean(ab.costs && ab.costs.items.length > 0);
    if (instMatch) return flattenForgeOps(ab.operations).length > Number(instMatch[1]);
    return true;
  };

  const condSet = new Set(conditions);
  const indexedAb = idx !== null && idx >= 0 && idx < allAbilities.length ? allAbilities[idx] : null;

  if (indexedAb && matchesStructure(indexedAb) && forgeAbilityMatchesConditions(indexedAb, condSet)) {
    return { ir, cardIndex, ab: indexedAb };
  }
  for (const ab of allAbilities) {
    if (matchesStructure(ab) && forgeAbilityMatchesConditions(ab, condSet)) {
      return { ir, cardIndex, ab };
    }
  }
  for (const ab of allAbilities) {
    if (forgeAbilityMatchesConditions(ab, condSet)) {
      return { ir, cardIndex, ab };
    }
  }
  if (indexedAb && matchesStructure(indexedAb)) {
    return { ir, cardIndex, ab: indexedAb };
  }
  if (wantsTrigger) {
    const firstTrig = allAbilities.find((a) => a.kind === "triggered");
    if (firstTrig) return { ir, cardIndex, ab: firstTrig };
  }
  if (wantsCost) {
    const firstCost = allAbilities.find((a) => Boolean(a.costs && a.costs.items.length > 0));
    if (firstCost) return { ir, cardIndex, ab: firstCost };
  }
  return { ir, cardIndex, ab: indexedAb };
}

function isMultiManaProducerForge(
  fact: CardFactProfile,
  ab: ForgeLoweredAbility | null,
  ir: ForgeCardIR | null,
): boolean {
  const checkOps = (ops: readonly ForgeLoweredOperation[]): boolean =>
    ops.some((op) => {
      if (op.op !== "add-mana" || !op.manaProduction) return false;
      const amt = op.manaProduction.amount;
      if (
        amt.kind === "valid-count" ||
        amt.kind === "x-cost" ||
        amt.kind === "counter-count" ||
        amt.kind === "devotion"
      ) {
        return true;
      }
      if (amt.kind === "constant" && amt.value >= 2) return true;
      return false;
    });

  if (ab && checkOps(flattenForgeOps(ab.operations))) return true;
  if (ir) {
    for (const face of ir.faces) {
      for (const a of face.abilities) {
        if (checkOps(flattenForgeOps(a.operations))) return true;
      }
    }
  }
  return isMultiManaProducerFact(fact);
}

function evaluatePayoffAxisForge(params: {
  family: string;
  event: string;
  fromFact: CardFactProfile;
  toFact: CardFactProfile;
  fromIr: ForgeCardIR | null;
  toIr: ForgeCardIR | null;
  fromForgeAb: ForgeLoweredAbility | null;
  toForgeAb: ForgeLoweredAbility | null;
  fromCardOps: ReadonlySet<ForgeCanonicalOpKind>;
  toCardOps: ReadonlySet<ForgeCanonicalOpKind>;
  fromAbRepeatableRole: boolean;
  toRoles: ReadonlyArray<BasicAnalysisHandoffV7["capabilityFeatures"]["roles"][number]>;
}): { w: number; tag: string; narrowScope: boolean } {
  const {
    family,
    event,
    fromFact,
    toFact,
    fromIr,
    toIr,
    fromForgeAb,
    toForgeAb,
    fromCardOps,
    toCardOps,
    fromAbRepeatableRole,
    toRoles,
  } = params;

  const fromOpsList = fromForgeAb ? flattenForgeOps(fromForgeAb.operations) : [];
  const toOpsList = toForgeAb ? flattenForgeOps(toForgeAb.operations) : [];
  const fromOps = new Set<ForgeCanonicalOpKind>(fromOpsList.map((o) => o.op));
  const toOps = new Set<ForgeCanonicalOpKind>(toOpsList.map((o) => o.op));
  const fromCardText = getCardFullText(fromFact);
  const toCardText = getCardFullText(toFact);
  const fromTypes = fromFact.faces[0]?.cardTypes ?? [];
  const toTypes = toFact.faces[0]?.cardTypes ?? [];

  // 1. Trigger / Activation / Counter / Token / Damage / Mana Multipliers
  if (family === "trigger-or-activation-multiplier" || family === "multiplier-synergy") {
    const narrowScope = /\bchoose a planeswalker type\b|\bcopy the next\b/i.test(fromCardText);
    const isReplacementDoubler =
      fromForgeAb?.kind === "replacement" ||
      fromOps.has("replacement-doubler") ||
      fromCardOps.has("replacement-doubler");
    const insteadBoost =
      isReplacementDoubler && !DOWNSIDE_ENTRY_COST_RX.test(fromCardText) ? 1.15 : 1.0;

    if (event === "mana-x") {
      const multi = isMultiManaProducerForge(toFact, toForgeAb, toIr);
      return { w: (multi ? 1.48 : 1.12) * insteadBoost, tag: "mult-mana", narrowScope };
    }
    if (event === "damage-x") {
      return { w: 1.32 * insteadBoost, tag: "mult-damage", narrowScope };
    }
    if (toTypes.includes("Land")) {
      return { w: 0.55 * insteadBoost, tag: "mult-land-etb", narrowScope };
    }
    if (toTypes.includes("Planeswalker")) {
      const pwHigh =
        toFact.manaValue >= 5 || /\bemblem\b|\bextra turn\b|\beach opponent\b/i.test(toCardText);
      return { w: (pwHigh ? 1.62 : 1.44) * insteadBoost, tag: "mult-planeswalker", narrowScope };
    }
    const toHighImpact =
      toOps.has("recursion-reanimate") ||
      toOps.has("tutor-search") ||
      toOps.has("create-token") ||
      toOps.has("interaction-exile-removal") ||
      toOps.has("extra-turn") ||
      toOps.has("win-game") ||
      /\binitiative\b|\bventure\b/i.test(toCardText);
    if (toHighImpact) {
      return { w: 1.62 * insteadBoost, tag: "mult-high-etb", narrowScope };
    }
    const toCantripOnly =
      toOps.size > 0 &&
      [...toOps].every(
        (o) => o === "draw" || o === "scry" || o === "surveil" || o === "gain-life",
      );
    if (toCantripOnly) {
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
      (fromOps.has("self-bounce-engine") ||
        /\bwhen\b[^.\n]*\benters\b[^.\n]*\breturn a land you control\b/i.test(fromCardText))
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
      toCardOps.has("replacement-doubler") ||
      Boolean(
        toIr?.faces.some((f) =>
          f.abilities.some(
            (a) =>
              a.kind === "triggered" &&
              !isSelfOnlyForgeSelector(a.trigger?.validCard) &&
              (a.trigger?.canonicalEvent === "etb" || a.trigger?.canonicalEvent === "spell-cast"),
          ),
        ),
      );
    const hasMultiTargetOrBoardImpact =
      toOpsList.some((o) => o.isMassEffect) ||
      toOps.has("recursion-reanimate") ||
      toOps.has("extra-turn") ||
      toCardOps.has("replacement-doubler") ||
      /\bfor each opponent\b|\beach opponent\b|\binitiative\b|\bventure\b/i.test(toCardText);
    const isSmallOneShotCantrip =
      !hasRepeatableEngine &&
      !hasMultiTargetOrBoardImpact &&
      toFact.manaValue <= 3 &&
      (toOps.has("draw") ||
        toOps.has("scry") ||
        toOps.has("surveil") ||
        toOps.has("gain-life") ||
        /\bsearch your library for a basic land\b/i.test(toCardText));

    if (hasRepeatableEngine || hasMultiTargetOrBoardImpact) {
      const cheatScale = toFact.manaValue >= 5 ? 1.6 : toFact.manaValue >= 4 ? 1.46 : 1.34;
      return { w: cheatScale, tag: "cheat-high-engine", narrowScope: false };
    }
    if (isSmallOneShotCantrip) {
      return { w: 0.62, tag: "cheat-small-cantrip", narrowScope: false };
    }
    return { w: toFact.manaValue >= 5 ? 1.3 : 1.05, tag: "cheat-standard", narrowScope: false };
  }

  // 3. Untap-Ramp Synergy
  if (family === "untap-ramp-synergy") {
    return isMultiManaProducerForge(toFact, toForgeAb, toIr)
      ? { w: 1.6, tag: "untap-explosive-mana", narrowScope: false }
      : { w: 0.88, tag: "untap-free-ramp", narrowScope: false };
  }

  // 4. Graveyard Zone Supply
  if (family === "zone-supply") {
    const isTargetedTutorToGy =
      event.startsWith("gy:entomb") ||
      fromOps.has("tutor-search") ||
      /\bsearch your library\b[^.\n]*\bgraveyard\b/i.test(fromCardText);
    const isHandDump =
      fromOpsList.some((o) => o.op === "discard" && o.isMassEffect) ||
      /\bdiscard your hand\b/i.test(fromCardText);
    const fromSelfEtb =
      fromForgeAb?.kind === "triggered" &&
      fromForgeAb.trigger?.canonicalEvent === "etb" &&
      isSelfOnlyForgeSelector(fromForgeAb.trigger?.validCard);
    const isOneShotSelfDiscard =
      fromForgeAb?.kind === "keyword" ||
      Boolean(fromForgeAb?.costs?.items.some((c) => c.kind === "discard" && c.isSelf)) ||
      Boolean(fromForgeAb?.costs?.sacrificesSelf) ||
      fromSelfEtb ||
      DOWNSIDE_ENTRY_COST_RX.test(fromCardText);
    const isOneShotSurveilLand =
      fromTypes.includes("Land") && (fromOps.has("surveil") || /\bsurveil 1\b/i.test(fromCardText));
    const isRepeatableGyEngine =
      !isOneShotSelfDiscard &&
      !isOneShotSurveilLand &&
      !isHandDump &&
      (fromAbRepeatableRole ||
        (fromForgeAb?.kind === "triggered" && !fromSelfEtb) ||
        (fromForgeAb?.kind === "activated" && !fromForgeAb.costs?.sacrificesSelf));
    const toIsBreachOrReanimator =
      toOps.has("recursion-reanimate") ||
      toOps.has("cast-or-play-permission") ||
      Boolean(toIr?.summary.hasRecursion) ||
      /\bescape\b|\bdelirium\b/i.test(toCardText);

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

  // 5. Counter Synergy
  if (family === "counter-synergy") {
    const isCounterDoubler =
      fromOps.has("replacement-doubler") ||
      /\bdouble the number of\b|\btwice that many\b/i.test(fromCardText);
    const isRepeatableProliferate =
      fromOps.has("proliferate") &&
      (fromForgeAb?.kind === "triggered" ||
        (fromForgeAb?.kind === "activated" && !fromForgeAb.costs?.sacrificesSelf));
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
    if (event === "counter:lore" && (fromOps.has("remove-counter") || toOps.has("remove-counter"))) {
      return { w: 1.16, tag: "counter-saga-engine", narrowScope: false };
    }
    return { w: toIsHighImpactPw ? 1.1 : 0.86, tag: "counter-standard", narrowScope: false };
  }

  // 6. Flash / Topdeck Synergy
  if (family === "flash-or-topdeck-synergy") {
    if (event === "topdeck:flash") {
      const highFlashPayoff =
        toOps.has("draw") ||
        toOps.has("impulse-draw") ||
        toOps.has("delayed-card-advantage") ||
        toFact.manaValue <= 3;
      return { w: highFlashPayoff ? 1.44 : 1.08, tag: "flash-unlock-payoff", narrowScope: false };
    }
    if (event === "topdeck:mv-payoff") {
      return {
        w: fromFact.manaValue >= 8 ? 1.34 : 1.14,
        tag: "topdeck-mv-payoff",
        narrowScope: false,
      };
    }
    if (event === "topdeck:mv-setup" || event === "topdeck:filter-for-cast-permission") {
      return { w: 1.28, tag: "topdeck-engine-setup", narrowScope: false };
    }
    if (event === "topdeck:miracle-setup") {
      return { w: 1.24, tag: "topdeck-miracle-setup", narrowScope: false };
    }
    if (event === "topdeck:tutor-to-draw") {
      return { w: 1.3, tag: "topdeck-tutor-to-draw", narrowScope: false };
    }
    if (event === "topdeck:scry-trigger" || event === "topdeck:surveil-trigger") {
      const highTrig =
        toOps.has("draw") ||
        toOps.has("create-token") ||
        toOps.has("recursion-reanimate") ||
        toOps.has("put-counter");
      return { w: highTrig ? 1.22 : 0.98, tag: "topdeck-scry-surveil-payoff", narrowScope: false };
    }
    return { w: 0.98, tag: "flash-topdeck-std", narrowScope: false };
  }

  // 7. Opponent-Action Enabler
  if (family === "opponent-action-enabler") {
    const isOppAgentLock =
      event === "opponent:forced-search" &&
      (toOps.has("gain-control") ||
        toOps.has("replacement-skip-or-modify") ||
        /\bcontrol\b[^.\n]*\bwhile\b[^.\n]*\bsearching\b/i.test(toCardText));
    const isMassWheelOrPunish =
      toOps.has("draw") ||
      toOps.has("create-token") ||
      toOps.has("lose-life") ||
      toOps.has("drain-life") ||
      toOps.has("interaction-damage");
    if (isOppAgentLock) return { w: 1.56, tag: "opp-search-theft", narrowScope: false };
    if (isMassWheelOrPunish) return { w: 1.28, tag: "opp-draw-punish", narrowScope: false };
    return { w: 0.98, tag: "opp-action-std", narrowScope: false };
  }

  // 8. Core Theme Cast / Enter Triggers
  if (family === "cast-trigger" || family === "enter-trigger") {
    const drawsOrControls =
      toOps.has("draw") ||
      toOps.has("impulse-draw") ||
      toOps.has("delayed-card-advantage") ||
      toOps.has("interaction-destroy-removal") ||
      toOps.has("interaction-exile-removal") ||
      toOps.has("proliferate") ||
      toOps.has("recursion-reanimate") ||
      toOps.has("tutor-search");
    const makesManaOrTokens =
      toOps.has("create-token") ||
      toOps.has("add-mana") ||
      toOps.has("copy-spell") ||
      toOps.has("copy-permanent");
    if (drawsOrControls)
      return { w: 1.08, tag: "theme-draw-or-control-engine", narrowScope: false };
    if (makesManaOrTokens)
      return { w: 0.94, tag: "theme-mana-or-token-engine", narrowScope: false };
    return { w: 0.45, tag: "theme-minor-trigger", narrowScope: false };
  }

  // 9. Entry Replacement
  if (family === "entry-replacement") {
    return { w: 0.92, tag: "untap-tapped-land", narrowScope: false };
  }

  // 10. Token / Sacrifice / Dies / Landfall / Draw-Replacement / Draw-or-Life
  if (
    family === "token-to-sacrifice" ||
    family === "dies-trigger" ||
    family === "token-to-payoff" ||
    family === "draw-replacement" ||
    family === "landfall-supply" ||
    family === "draw-or-life-payoff"
  ) {
    const isOneShotAdditionalSacCost =
      family === "token-to-sacrifice" && toForgeAb?.kind === "spell";
    if (isOneShotAdditionalSacCost) {
      return { w: 0.32, tag: "oneshot-additional-cost-fodder", narrowScope: false };
    }
    if (event.startsWith("lord:")) {
      return { w: 0.96, tag: "lord-buff-payoff", narrowScope: false };
    }
    const highPayoff =
      toOps.has("draw") ||
      toOps.has("impulse-draw") ||
      toOps.has("tutor-search") ||
      toOps.has("recursion-reanimate") ||
      toOps.has("add-mana") ||
      toOps.has("create-token") ||
      toOps.has("drain-life") ||
      toOps.has("lose-life") ||
      toOps.has("interaction-damage");
    return { w: highPayoff ? 1.08 : 0.84, tag: `${family}-payoff`, narrowScope: false };
  }

  // 11. Cost Reduction / Count Support / Payment Fodder
  if (family === "cost-reduction-synergy")
    return { w: 0.65, tag: "cost-reduction", narrowScope: false };
  if (family === "count-support") {
    const isWinconOrBigMana =
      toOps.has("win-game") ||
      toOps.has("add-mana") ||
      /\bwin the game\b|\badd\b[^.\n]*\bequal to\b|\bwhere x is the number of\b/i.test(toCardText);
    return {
      w: isWinconOrBigMana ? 0.82 : 0.4,
      tag: isWinconOrBigMana ? "count-win-or-bigmana" : "count-minor",
      narrowScope: false,
    };
  }
  if (family === "payment-support") {
    const isHighMvOneShotAdditionalCost =
      toFact.manaValue >= 5 && toForgeAb?.kind === "spell";
    if (isHighMvOneShotAdditionalCost) {
      return { w: 0.22, tag: "oneshot-additional-cost-fodder", narrowScope: false };
    }
    return { w: fromFact.manaValue >= 5 ? 0.3 : 0.42, tag: "payment-fodder", narrowScope: false };
  }

  return { w: 0.85, tag: "default", narrowScope: false };
}

function evaluateEndpointPersistenceForge(
  fact: CardFactProfile,
  ab: ForgeLoweredAbility | null,
  ir: ForgeCardIR | null,
  diagnostics?: ForgeScoringDiagnostics,
): {
  kind: string;
  w: number;
  isLand: boolean;
  isRepeatable: boolean;
  hasCombatGate: boolean;
  oncePerTurn: boolean;
} {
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
      oncePerTurn: false,
    };
  }

  if (ab) {
    const ops = flattenForgeOps(ab.operations);

    if (ab.kind === "spell") {
      return {
        kind: "one-shot-spell",
        w: 0.62,
        isLand: false,
        isRepeatable: false,
        hasCombatGate: false,
        oncePerTurn: false,
      };
    }

    if (ab.kind === "saga-chapter") {
      return {
        kind: "perm-saga-chapter",
        w: 0.78,
        isLand: false,
        isRepeatable: false,
        hasCombatGate: false,
        oncePerTurn: true,
      };
    }

    if (ab.kind === "replacement" || ab.kind === "static") {
      const desc = ab.description ?? "";
      const isDownside =
        ops.some((o) => o.op === "enter-tapped") || DOWNSIDE_ENTRY_COST_RX.test(desc);
      if (isDownside) {
        return {
          kind: "downside-entry-cost",
          w: 0.55,
          isLand,
          isRepeatable: false,
          hasCombatGate: false,
          oncePerTurn: false,
        };
      }
      const isPositiveMultiplier =
        ab.kind === "replacement" ||
        ops.some((o) => o.op === "replacement-doubler" || o.op === "replacement-skip-or-modify");
      if (isPositiveMultiplier) {
        return {
          kind: "positive-replacement",
          w: 1.24,
          isLand,
          isRepeatable: true,
          hasCombatGate: false,
          oncePerTurn: ab.oncePerTurn,
        };
      }
      return {
        kind: "perm-static",
        w: 1.04,
        isLand,
        isRepeatable: true,
        hasCombatGate: false,
        oncePerTurn: ab.oncePerTurn,
      };
    }

    if (ab.kind === "triggered") {
      let hasCombatGate = false;
      if (ab.trigger && typeof ab.trigger.combatDamageOnly === "boolean") {
        hasCombatGate = ab.trigger.combatDamageOnly;
        if (hasCombatGate && diagnostics) {
          diagnostics.combatGatedRelations += 1;
        }
      } else {
        const fallbackText = ab.trigger?.statement || ab.description || getCardFullText(fact);
        hasCombatGate = COMBAT_DAMAGE_GATE_RX.test(fallbackText);
        if (hasCombatGate && diagnostics) {
          diagnostics.combatGatedRelations += 1;
          diagnostics.combatRegexFallbacks += 1;
        }
      }

      const isSelfOnly =
        (ab.trigger?.canonicalEvent === "etb" || ab.trigger?.canonicalEvent === "dies") &&
        isSelfOnlyForgeSelector(ab.trigger?.validCard);
      if (isSelfOnly) {
        return {
          kind: isLand ? "land-self-etb" : "perm-self-etb",
          w: isLand ? 0.58 : 0.76,
          isLand,
          isRepeatable: false,
          hasCombatGate: false,
          oncePerTurn: false,
        };
      }
      if (ab.oncePerTurn) {
        return {
          kind: "perm-once-per-turn-trigger",
          w: 0.94,
          isLand,
          isRepeatable: true,
          hasCombatGate,
          oncePerTurn: true,
        };
      }
      return {
        kind: "perm-repeatable-trigger",
        w: 1.08,
        isLand,
        isRepeatable: true,
        hasCombatGate,
        oncePerTurn: false,
      };
    }

    if (ab.kind === "activated") {
      const selfConsumes = Boolean(
        ab.costs?.sacrificesSelf ||
          ab.costs?.items.some((c) => (c.kind === "exile" || c.kind === "discard") && c.isSelf),
      );
      if (selfConsumes) {
        return {
          kind: "perm-activated-oneshot",
          w: 0.76,
          isLand,
          isRepeatable: false,
          hasCombatGate: false,
          oncePerTurn: false,
        };
      }
      if (ab.costs?.isLoyaltyCost) {
        return {
          kind: "perm-planeswalker",
          w: 1.04,
          isLand: false,
          isRepeatable: true,
          hasCombatGate: false,
          oncePerTurn: true,
        };
      }
      if (ab.oncePerTurn) {
        return {
          kind: "perm-activated-once-per-turn",
          w: 0.88,
          isLand,
          isRepeatable: true,
          hasCombatGate: false,
          oncePerTurn: true,
        };
      }
      if (ab.costs?.tapsSelf) {
        return {
          kind: "perm-activated-tap",
          w: 0.92,
          isLand,
          isRepeatable: true,
          hasCombatGate: false,
          oncePerTurn: false,
        };
      }
      return {
        kind: "perm-activated-repeatable",
        w: 1.12,
        isLand,
        isRepeatable: true,
        hasCombatGate: false,
        oncePerTurn: false,
      };
    }

    if (ab.kind === "keyword") {
      if (ab.forgeHead.startsWith("K:Cycling") || ab.forgeHead.startsWith("K:TypeCycling")) {
        return {
          kind: "perm-activated-oneshot",
          w: 0.76,
          isLand,
          isRepeatable: false,
          hasCombatGate: false,
          oncePerTurn: false,
        };
      }
      return {
        kind: "perm-static",
        w: 1.0,
        isLand,
        isRepeatable: true,
        hasCombatGate: false,
        oncePerTurn: false,
      };
    }
  }

  // Fallback when endpoint has no ability (card-level endpoint) or card missing from Forge IR
  if (!ir) {
    const regexCombat = COMBAT_DAMAGE_GATE_RX.test(getCardFullText(fact));
    if (regexCombat && diagnostics) {
      diagnostics.combatGatedRelations += 1;
      diagnostics.combatRegexFallbacks += 1;
    }
    return {
      kind: isPlaneswalker ? "perm-planeswalker" : isLand ? "land" : "perm-card",
      w: isPlaneswalker ? 1.08 : isLand ? 0.85 : 0.92,
      isLand,
      isRepeatable: isPlaneswalker || isLand,
      hasCombatGate: regexCombat,
      oncePerTurn: isPlaneswalker,
    };
  }
  if (isPlaneswalker) {
    return {
      kind: "perm-planeswalker",
      w: 1.08,
      isLand: false,
      isRepeatable: true,
      hasCombatGate: false,
      oncePerTurn: true,
    };
  }
  if (isLand) {
    return {
      kind: "land",
      w: 0.85,
      isLand: true,
      isRepeatable: true,
      hasCombatGate: false,
      oncePerTurn: false,
    };
  }
  return {
    kind: "perm-card",
    w: 0.92,
    isLand: false,
    isRepeatable: false,
    hasCombatGate: false,
    oncePerTurn: false,
  };
}

function computeSpecificityDecay(distinctCount: number): number {
  if (distinctCount <= SPECIFICITY_DECAY_THRESHOLD) return 1.0;
  return Math.max(0.55, Math.pow(SPECIFICITY_DECAY_THRESHOLD / distinctCount, 0.35));
}

function resolveAxis3EngineSide(params: {
  rel: ScoreableRelation;
  fromFact: CardFactProfile;
  toFact: CardFactProfile;
  fromForgeAb: ForgeLoweredAbility | null;
  toCastMv: number;
}): "from" | "to" | "both" {
  const { rel, fromFact, toFact, fromForgeAb, toCastMv } = params;
  const event = rel.event ?? "";

  // 1. Topdeck family (`topdeck:*`)
  if (event === "topdeck:mv-payoff") return "to";
  if (event === "topdeck:miracle-setup") return "from";
  if (event.startsWith("topdeck:")) {
    if (rel.to.definitionId === null) return "from";
    if (rel.from.definitionId === null) return "to";
    return "both";
  }

  // 2. Reanimation / cheat-into-battlefield (`copy-enter`)
  if (rel.family === "copy-enter") {
    const fromOps = fromForgeAb ? flattenForgeOps(fromForgeAb.operations) : [];
    const isCheat =
      fromOps.some(
        (o) =>
          o.op === "recursion-reanimate" ||
          o.originZone === "graveyard" ||
          o.originZone === "library" ||
          o.originZone === "hand",
      ) || /\bgraveyard\b|\blibrary\b/i.test(fromForgeAb?.description ?? getCardFullText(fromFact));
    if (isCheat) return "from";
  }

  // 3. Free-cast / alternate-cast carriers (`cast-from:*`, `discard:cycling`, `cycled:trigger`)
  if (
    (event === "cast-from:exile" ||
      event === "cast-from:graveyard" ||
      event === "cast-from:library" ||
      event === "discard:cycling" ||
      event === "cycled:trigger") &&
    rel.from.definitionId === null
  ) {
    return "to";
  }

  // 4. Graveyard supply (`zone-supply` / `gy:*`)
  if (rel.family === "zone-supply" || event.startsWith("gy:")) {
    if (
      event.endsWith("gy-exile-cost") &&
      (toFact.keywords.some((k) => /delve/i.test(k)) || toCastMv >= 6)
    ) {
      return "from";
    }
    return "to";
  }

  return "both";
}

/**
 * Score all mechanism relations deterministically using the 3-axis model
 * (Payoff × Repeatability × Direction-Aware Difficulty) normalized cleanly onto `(0, 1.0]`.
 * All scores & breakdowns are strictly `internal` (never exposed directly in player UI/reports).
 *
 * When `forgeCardsByOracle` is omitted (legacy path), executes the frozen legacy scoring branch
 * byte-for-byte unchanged. When provided, uses native `ForgeCardIR@1` fields, `combatDamageOnly`,
 * `oncePerTurn` attenuation, non-cast carrier Axis 3 exemption, and specificity decay.
 */
export function scoreMechanismRelationsV2<T extends ScoreableRelation>(
  relations: readonly T[],
  basic: BasicAnalysisHandoffV7,
  policy: SynergyBaseScorePolicy = SYNERGY_BASE_SCORE_POLICY_V1,
  forgeCardsByOracle?: ReadonlyMap<string, ForgeCardIR>,
  diagnostics?: ForgeScoringDiagnostics,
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

  if (forgeCardsByOracle) {
    const indexCache = new Map<string, ForgeCardAbilityIndex>();
    const outTargetsByAbility = new Map<string, Set<string>>();
    const inSourcesByAbility = new Map<string, Set<string>>();

    for (const rel of relations) {
      if (rel.polarity !== "synergy") continue;
      const outKey = `${rel.from.oracleId}|${rel.from.definitionId ?? ""}`;
      let outSet = outTargetsByAbility.get(outKey);
      if (!outSet) {
        outSet = new Set<string>();
        outTargetsByAbility.set(outKey, outSet);
      }
      outSet.add(rel.to.oracleId);

      const inKey = `${rel.to.oracleId}|${rel.to.definitionId ?? ""}`;
      let inSet = inSourcesByAbility.get(inKey);
      if (!inSet) {
        inSet = new Set<string>();
        inSourcesByAbility.set(inKey, inSet);
      }
      inSet.add(rel.from.oracleId);
    }

    return relations.map((rel) => {
      const fromFact = factByOracle.get(rel.from.oracleId);
      const toFact = factByOracle.get(rel.to.oracleId);
      if (!fromFact || !toFact) return { ...rel };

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

      const fromResolved = resolveForgeAbility({
        oracleId: rel.from.oracleId,
        definitionId: rel.from.definitionId,
        pointer: rel.from.pointer,
        conditions: rel.conditions,
        capByOracle,
        forgeCardsByOracle,
        indexCache,
      });
      const toResolved = resolveForgeAbility({
        oracleId: rel.to.oracleId,
        definitionId: rel.to.definitionId,
        pointer: rel.to.pointer,
        conditions: rel.conditions,
        capByOracle,
        forgeCardsByOracle,
        indexCache,
      });

      const fromRoles = rolesByOracle.get(rel.from.oracleId) ?? [];
      const toRoles = rolesByOracle.get(rel.to.oracleId) ?? [];
      const fromAbRepeatableRole =
        rel.from.definitionId !== null &&
        fromRoles.some((r) => r.definitionId === rel.from.definitionId && r.repeatable);

      const payoff = evaluatePayoffAxisForge({
        family: rel.family,
        event: rel.event ?? "",
        fromFact,
        toFact,
        fromIr: fromResolved.ir,
        toIr: toResolved.ir,
        fromForgeAb: fromResolved.ab,
        toForgeAb: toResolved.ab,
        fromCardOps: fromResolved.cardIndex?.cardOps ?? new Set(),
        toCardOps: toResolved.cardIndex?.cardOps ?? new Set(),
        fromAbRepeatableRole,
        toRoles,
      });

      const kFrom = evaluateEndpointPersistenceForge(
        fromFact,
        fromResolved.ab,
        fromResolved.ir,
        diagnostics,
      );
      const kTo = evaluateEndpointPersistenceForge(toFact, toResolved.ab, toResolved.ir);
      const hasOncePerTurn = kFrom.oncePerTurn || kTo.oncePerTurn;
      const bothRepeatableBonus =
        kFrom.isRepeatable && kTo.isRepeatable && !kFrom.isLand && !kTo.isLand && !hasOncePerTurn
          ? policy.bothRepeatableLoopBonus
          : 1.0;
      const repeatabilityWeight =
        Math.pow(kTo.w, 0.6) * Math.pow(kFrom.w, 0.4) * bothRepeatableBonus;

      const fromCastMv =
        manaByOracle.get(rel.from.oracleId)?.castableManaValue ??
        getCurveDisplayCost(fromFact).manaValue;
      const toCastMv =
        manaByOracle.get(rel.to.oracleId)?.castableManaValue ??
        getCurveDisplayCost(toFact).manaValue;
      const engineSide = resolveAxis3EngineSide({
        rel,
        fromFact,
        toFact,
        fromForgeAb: fromResolved.ab,
        toCastMv,
      });

      let effMv: number;
      if (engineSide === "from") {
        effMv = fromCastMv;
      } else if (engineSide === "to") {
        effMv = toCastMv;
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
      const maxEndpointQty = Math.max(fromFact.quantity, toFact.quantity);
      const multiCopyFactor =
        maxEndpointQty > 1 ? Math.min(1.45, 1 + 0.14 * Math.log(maxEndpointQty)) : 1.0;
      const pFrom = manaByOracle.get(rel.from.oracleId)?.producerAwareOnCurve ?? 1.0;
      const pTo = manaByOracle.get(rel.to.oracleId)?.producerAwareOnCurve ?? 1.0;
      const geoOnCurve =
        engineSide === "from"
          ? Math.max(0.01, pFrom)
          : engineSide === "to"
            ? Math.max(0.01, pTo)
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

      let combatGateApplied = kFrom.hasCombatGate;
      if (!combatGateApplied && rel.family === "trigger-or-activation-multiplier") {
        if (
          toResolved.ab?.kind === "triggered" &&
          toResolved.ab.trigger &&
          typeof toResolved.ab.trigger.combatDamageOnly === "boolean"
        ) {
          combatGateApplied = toResolved.ab.trigger.combatDamageOnly;
          if (combatGateApplied && diagnostics) {
            diagnostics.combatGatedRelations += 1;
          }
        } else if (!fromResolved.ir) {
          combatGateApplied = COMBAT_DAMAGE_GATE_RX.test(getCardFullText(fromFact));
          if (combatGateApplied && diagnostics) {
            diagnostics.combatGatedRelations += 1;
            diagnostics.combatRegexFallbacks += 1;
          }
        }
      }
      const combatFactor = combatGateApplied ? policy.combatGateDiscount : 1.0;
      const scopeFactor = payoff.narrowScope ? policy.narrowScopeDiscount : 1.0;

      const outDistinct =
        outTargetsByAbility.get(`${rel.from.oracleId}|${rel.from.definitionId ?? ""}`)?.size ?? 0;
      const inDistinct =
        inSourcesByAbility.get(`${rel.to.oracleId}|${rel.to.definitionId ?? ""}`)?.size ?? 0;
      const specificityFactor = Math.max(
        0.55,
        computeSpecificityDecay(outDistinct) * computeSpecificityDecay(inDistinct),
      );

      const difficultyWeight =
        mvFactor *
        multiCopyFactor *
        castabilityFactor *
        wRel *
        commanderBoost *
        combatFactor *
        scopeFactor *
        specificityFactor;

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
