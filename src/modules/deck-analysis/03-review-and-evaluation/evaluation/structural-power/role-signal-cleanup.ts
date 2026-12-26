import { type RoleAwareBasicHandoff as BasicAnalysisHandoffV7 } from "../../../01-basic-analysis/basic-v2";
import {
  classifyFastManaLand,
  computeManaCostMv,
  getCurveDisplayCost,
  getEffectiveCastableCost,
} from "../../../01-basic-analysis/mana-v2";
import { computeSelectionQualityMultiplier } from "../../../01-basic-analysis/roles/role-taxonomy-v3";
import { isFreeAlternativeCostCard } from "../aggregate/non-combo-closers";
import type { DeckManaHorizonV2 } from "./mana-horizon";

export const ROLE_SIGNAL_CLEANUP_POLICY = Object.freeze({
  version: "RoleSignalCleanupPolicy@1",
});

export interface CleanedRoleSignals {
  policyVersion: typeof ROLE_SIGNAL_CLEANUP_POLICY.version;
  // Interaction (active disruption ONLY — pure permanent protection separated into Resilience)
  activeInteractionCount: number;
  activeInteractionUnits: number;
  freeAndOneMvInteractionUnits: number;
  interactionEffectiveAvgMv: number;
  interactionInstantRatio: number;
  counterspellUnits: number;
  counterspellCount: number;
  /** Proactive stack locks & cast-restriction effects (Silence, Orim's Chant, Grand Abolisher, Rule of Law, Ranger-Captain). */
  stackLockUnits: number;
  spotRemovalUnits: number;
  boardWipeUnits: number;
  staxHateUnits: number;
  /** Distinct active disruption axes out of 5: counterspell, spot-removal, board-wipe, stax, graveyard-hate. */
  activeDisruptionAxes: number;

  // Resilience defense & recovery
  stackProtectionUnits: number;
  permanentProtectionUnits: number;
  trueRecursionUnits: number;
  /** Only true nonland tutors (excludes utility-land/gate tutors) contributing to rebuild resilience. */
  nonlandTutorRecoveryUnits: number;

  // Tutors (strictly stratified by target breadth & cost)
  universalTutorCount: number;
  broadNonlandTutorCount: number;
  narrowNonlandTutorCount: number;
  utilityLandTutorCount: number;
  /** Breadth- and cost-weighted true tutor units (utility-land tutors sharply discounted unless deck has high-value utility lands). */
  weightedTrueTutorUnits: number;
  /** Tutorable nonland oracle IDs (used to score closer/combo tutor folding). */
  tutorableOracleIds: Set<string>;

  // Draw, selection & commander-zone engines
  netDrawUnits: number;
  repeatableDrawUnits: number;
  opponentDrivenDrawUnits: number;
  filteringSelectionUnits: number;
  commanderZoneDrawUnits: number;
  hasCommandZoneManaSinkOutlet: boolean;
  /** Command-zone ETB repeatable exile/cast/dungeon/value outlet (Etali, Sefris, Tivit, Kefka, Dack). */
  hasCommandZoneEtbOutlet: boolean;
  /** Command-zone mana-cheating / free-cast / reanimation / polymorph engine (Etali, Pantlaza, Sefris, Slimefoot, Kinnan, Winota, Dack, Keene, Tayam). */
  hasCommandZoneCheatEngine: boolean;
  /** Command-zone repeatable nonland tutor directly onto the battlefield (Yisan, Arcum, Sisay, Magda, Oswald, Vannifar, Zur). */
  hasCommandZoneRepeatableTutorToBattlefield: boolean;
  hasZeroMvCommander: boolean;
  minCommanderMv: number;

  // Ramp (fast burst vs sustained)
  fastManaBurstUnits: number;
  sustainedRampUnits: number;
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

function round4(v: number): number {
  return Math.round(v * 10_000) / 10_000;
}

// Structural Oracle regexes (strictly rules-text based, zero card-name hardcoding)
const TRUE_COUNTER_RX = /\bcounter\s+(?:target|up\s+to\s+\w+\s+target|all\s+other\s+spells|each\s+spell)\b/i;
const STACK_REDIRECT_RX = /\b(?:choose\s+new\s+targets?\s+for|change\s+the\s+target\s+of|copy\s+target\s+(?:instant|sorcery|spell))\b/i;
const PROACTIVE_STACK_LOCK_RX =
  /\b(?:opponents?\s+can['’]t\s+cast\s+spells?|target\s+player\s+can['’]t\s+cast|players?\s+can['’]t\s+cast\s+(?:more\s+than\s+one\s+spell|noncreature\s+spells?|spells?\s+during\s+your\s+turn)|each\s+player\s+can['’]t\s+cast\s+more\s+than|can['’]t\s+cast\s+spells?\s+this\s+turn|can['’]t\s+cast\s+spells?\s+or\s+activate\s+abilities|spells?\s+you\s+cast\s+can['’]t\s+be\s+countered|spells?\s+cost\s+\{\d+\}\s+more\s+to\s+cast\s+except\s+during)\b/i;
const INSTANT_BLINK_PROTECT_RX =
  /\bexile\s+(?:up\s+to\s+\w+\s+)?target\s+(?:creature|permanent|artifact|planeswalker)[^.\n]*you\s+control[^.\n]*return\s+(?:it|that\s+card|them)\s+to\s+the\s+battlefield\b/i;
const CONDITIONAL_BOARD_COST_DISCOUNT_RX =
  /\b(?:convoke|delve|affinity\s+for|improvise|emerge|undaunted|assist|costs?\s+\{[^}]+\}\s+less\s+to\s+cast\s+for\s+each)\b/i;
const CMD_FREE_CAST_OR_CHEAT_RX =
  /\b(?:cast\s+[^.\n]*without\s+paying\s+(?:its|their)\s+mana\s+costs?|discover\s+|cascade\b|return\s+[^.\n]*target\s+creature\s+card\s+from\s+your\s+graveyard\s+to\s+the\s+battlefield|mill\s+(?:a|two|three|four|\d+|x)\s+cards?,?\s+then\s+return\s+[^.\n]*from\s+your\s+graveyard\s+to\s+the\s+battlefield|reveal\s+cards\s+from\s+the\s+top\s+of\s+your\s+library\s+until\s+[^.\n]*onto\s+the\s+battlefield|look\s+at\s+the\s+top\s+(?:five|six|seven|eight|nine|ten|\d+)\s+cards?\s+of\s+your\s+library[^.\n]*(?:onto\s+the\s+battlefield|into\s+your\s+hand)|put\s+a\s+[^.\n]*creature\s+card\s+from\s+among\s+them\s+onto\s+the\s+battlefield)\b/i;
const CMD_REPEATABLE_TUTOR_TO_BF_RX =
  /(?::|\bwhenever\b)[^\n]*\bsearch\s+(?:your|their)\s+library\s+for\s+(?:a|an)\s+[^.\n]*(?:card|permanent)[^.\n]*\b(?:put\s+it|onto)\s+the\s+battlefield\b/i;
const LAND_ONLY_SEARCH_RX =
  /\bsearch\s+(?:your|their)\s+library\s+for\s+(?:a|an)\s+(?:basic\s+|nonbasic\s+|plains|island|swamp|mountain|forest|gate|desert|cave|sphere|land)\b/i;
const CMD_ETB_WIN_OR_VALUE_OUTLET_RX =
  /\b(?:each\s+player\s+exiles\s+cards\s+from\s+the\s+top\s+of\s+their\s+library|venture\s+into\s+the\s+dungeon|investigate\b|each\s+opponent\s+loses\s+\d+\s+life|deals?\s+\d+\s+damage\s+to\s+(?:each\s+opponent|any\s+target)|reveal\s+cards\s+from\s+the\s+top\s+of\s+your\s+library\s+until\s+you\s+reveal\s+x\s+creature|each\s+player\s+discards\s+a\s+card[^.\n]*draw\s+a\s+card)\b/i;
const DEFENSIVE_PROTECTION_RX =
  /\b(?:hexproof|shroud|indestructible|protection\s+from|phase(?:s)?\s+out|prevent\s+all\s+(?:combat\s+)?damage|regenerate|can['’]t\s+be\s+the\s+target|can['’]t\s+be\s+countered|spells?\s+you\s+cast\s+can['’]t\s+be\s+countered|opponents?\s+can['’]t\s+cast\s+spells?\s+this\s+turn|you\s+can['’]t\s+lose\s+the\s+game\s+this\s+turn|ward\b)\b/i;
const TRUE_REMOVAL_RX =
  /\b(?:destroy\s+(?:target|all|each)|exile\s+(?:target|all|each)|return\s+(?:target|all)\s+(?:nonland\s+)?(?:creature|artifact|enchantment|permanent|planeswalker|spell)|fights?\s+target|deals?\s+(?:\d+|x)\s+damage\s+to\s+(?:any\s+target|target\s+(?:creature|planeswalker|permanent))|gets?\s+-\d+\/-\d+|each\s+opponent\s+sacrifices|target\s+player\s+sacrifices|gain\s+control\s+of\s+target|exchange\s+control\s+of|becomes?\s+a\s+\d+\/\d+|loses?\s+all\s+abilities|target\s+permanent\s+phases\s+out)\b/i;
const SELF_ONLY_MOVE_RX =
  /^\s*(?:imprint|put\s+[^.\n]*from\s+your\s+hand|exile\s+[^.\n]*from\s+your\s+hand|put\s+your\s+commander\s+into\s+your\s+hand)\b/i;
const TRUE_BOARD_WIPE_RX =
  /\b(?:destroy\s+all|exile\s+all|return\s+all\s+(?:nonland\s+)?(?:creatures?|permanents?|artifacts?|enchantments?)|all\s+creatures\s+get\s+-|each\s+player\s+sacrifices|each\s+opponent\s+sacrifices\s+(?:a|two|three|all|\d+|half)|deals?\s+(?:\d+|x)\s+damage\s+to\s+each\s+creature)\b/i;
const TRUE_STAX_RX =
  /\b(?:players?\s+can['’]t|opponents?\s+can['’]t|spells?\s+(?:your\s+opponents?\s+cast|cost)\s+\{\d+\}\s+more|artifacts?\s+(?:your\s+opponents?\s+control\s+)?enter\s+tapped|activated\s+abilities\s+of\s+artifacts?\s+can['’]t\s+be\s+activated|creatures?\s+can['’]t\s+attack\s+you\s+unless|each\s+player\s+can['’]t\s+cast\s+more\s+than|cards?\s+in\s+graveyards?\s+can['’]t|if\s+a\s+card\s+or\s+token\s+would\s+be\s+put\s+into\s+a\s+graveyard.*exile\s+it|can['’]t\s+search\s+libraries|don['’]t\s+untap\s+during\s+their\s+controllers)\b/i;
const GRAVEYARD_HATE_RX =
  /\b(?:exile\s+(?:all\s+cards?\s+from\s+)?(?:target\s+(?:player['’]s|opponent['’]s)|each\s+opponent['’]s|all)\s+graveyards?|exile\s+(?:up\s+to\s+\w+\s+)?target\s+cards?\s+from\s+(?:a\s+|an\s+opponent['’]s\s+)?graveyards?|if\s+a\s+card[^.\n]*would\s+be\s+put\s+into\s+a\s+graveyard[^.\n]*exile\s+it)\b/i;
const OPPONENT_TRIGGER_DRAW_RX =
  /\bwhenever\s+(?:an\s+opponent|a\s+player)\b[^.\n]*\bdraw\b/i;
const CYCLING_ONLY_RX = /\bcycling\s*\{/i;
const ZERO_NET_BRAINSTORM_RX =
  /\bdraw\s+(?:two|three|four)\s+cards?,?\s+then\s+put\s+(?:two|three)\s+cards?\s+from\s+your\s+hand\s+on\s+top\s+of\s+your\s+library\b/i;
const OPPONENT_GRANT_RAMP_RX =
  /\bits\s+controller\s+(?:creates?|may\s+search)\b|\btarget\s+opponent\s+creates?\b/i;
const RECURSION_RX =
  /\b(?:return\s+(?:up\s+to\s+\w+\s+)?target\s+[^.\n]*from\s+your\s+graveyard\s+to\s+(?:your\s+hand|the\s+battlefield|the\s+top)|you\s+may\s+(?:cast|play)\s+[^.\n]*from\s+your\s+graveyard|put\s+target\s+[^.\n]*from\s+a\s+graveyard\s+onto\s+the\s+battlefield|escape\b|unearth\b|flashback\b)\b/i;
const BURST_LIFE_OR_TOP_CARD_ADVANTAGE_RX =
  /\b(?:pay\s+\d+\s+life|lose\s+life\s+equal\s+to)[^.\n]*(?:put\s+that\s+card\s+into\s+your\s+hand|exile\s+the\s+top\s+card\s+of\s+your\s+library[^.\n]*into\s+your\s+hand|draw\s+a\s+card)|\bexile\s+the\s+top\s+card\s+of\s+your\s+library\s+face\s+down[^.\n]*into\s+your\s+hand|\bplay\s+lands\s+and\s+cast\s+spells\s+from\s+the\s+top\s+of\s+your\s+library\b/i;
const UNBOUNDED_MANA_SINK_LINE_RX =
  /^\s*(?:\{[^}]+\})+(?:\s*,[^:\n]*)?:\s*[^.\n]*(?:\bdraw\b|\bscry\b|\breveal\s+the\s+top\b|\bsearch\s+your\s+library\b|\bdeals?\s+\d+\s+damage\b|\beach\s+opponent\s+loses\b|\blook\s+at\s+the\s+top\b|\bmill\s+(?:a|two|three|four|\d+|x)\s+cards?,?\s+then\s+return\s+[^.\n]*from\s+your\s+graveyard\s+to\s+the\s+battlefield\b)/i;

function isInstantOrFlash(
  fact: BasicAnalysisHandoffV7["cardFacts"][number],
  fineTiming?: string,
): boolean {
  if (fineTiming === "instant-speed") return true;
  if (fact.keywords.includes("Flash")) return true;
  return fact.faces.some(
    (fc) =>
      fc.cardTypes.includes("Instant") ||
      /\bflash\b/i.test(fc.oracleText ?? "") ||
      /\bchannel\b/i.test(fc.oracleText ?? ""),
  );
}

function stripReminderText(text: string): string {
  return text.replace(/\([^)]*\)/g, " ");
}

function getEffectiveInteractionMv(
  fact: BasicAnalysisHandoffV7["cardFacts"][number],
  manaCardFloor: number | undefined,
): number {
  const isLand = fact.faces.some((fc) => fc.cardTypes.includes("Land"));
  const text = stripReminderText(fact.faces.map((fc) => fc.oracleText ?? "").join("\n"));
  if (isLand) {
    // Channel lands (Boseiju, Otawara, Eiganjo)
    const channelMatch = /\bchannel\s*—\s*((?:\{[^}]+\})+)/i.exec(text);
    if (channelMatch) {
      const mv = computeManaCostMv(channelMatch[1]);
      return Math.max(1, mv - 0.5); // Legendary discount / uncounterable efficiency
    }
    // Activated interaction lands (e.g. Encroaching Wastes {4}, {T}, Sac -> 5 MV; Memorial to War {4}{R} -> 6 MV;
    // Strip Mine / Wasteland / Bojuka Bog -> 1.0 MV).
    const actLines = text.split(/\r?\n/).filter((l) => l.includes(":"));
    let bestLandActMv: number | null = null;
    for (const line of actLines) {
      const colonIdx = line.indexOf(":");
      const costPart = line.slice(0, colonIdx);
      const effPart = line.slice(colonIdx + 1);
      if (/\b(?:destroy|exile|return|damage|counter|sacrifice|can['’]t)\b/i.test(effPart)) {
        const manaTokens = costPart.match(/\{(?:\d+|[WUBRGCXS](?:\/[WUBRGC2P])?)\}/gi);
        const actMv = manaTokens ? computeManaCostMv(manaTokens.join("")) : 0;
        const total = 1.0 + actMv;
        if (bestLandActMv === null || total < bestLandActMv) bestLandActMv = total;
      }
    }
    return bestLandActMv ?? 1.0;
  }
  const curveMv = getCurveDisplayCost(fact).manaValue;
  const xCount = ((fact.faces[0]?.manaCost ?? "").match(/\{X\}/gi) ?? []).length;
  const minCastMv = xCount > 0 ? curveMv + Math.min(2, xCount) : curveMv;
  const hasConditionalDiscount = CONDITIONAL_BOARD_COST_DISCOUNT_RX.test(text);
  // Never treat Convoke/Delve/Affinity/board-dependent cost reductions (floor=0) as 0-MV free interaction!
  const baseMv = hasConditionalDiscount || xCount > 0
    ? minCastMv
    : manaCardFloor !== undefined
      ? Math.min(minCastMv, manaCardFloor)
      : minCastMv;
  if (isFreeAlternativeCostCard(fact)) {
    // Pitch / commander-free / trap free spells act as ~0.25-0.45 MV in real stack battles
    return Math.min(baseMv, baseMv === 0 ? 0 : 0.45);
  }
  return baseMv;
}

/**
 * Layer A deterministic role signal cleanup:
 * - Evaluates free alternative-cost interaction at effective MV instead of printed MV;
 * - Separates active disruption (Interaction) from defensive permanent protection (Resilience);
 * - Eliminates ForgeCardIR/provisional misclassifications (self-exile/imprint/cycling/combat-keyword equipment/self-damage rocks);
 * - Stratifies tutors strictly by target breadth & cost (true nonland tutors vs utility-land/gate tutors);
 * - Recognizes command-zone repeatable draw/selection engines & unbounded mana-sink outlets.
 */
export function extractCleanedRoleSignals(
  basic: BasicAnalysisHandoffV7,
  horizon: DeckManaHorizonV2,
): CleanedRoleSignals {
  const factByOracle = new Map(basic.cardFacts.map((f) => [f.oracleId, f]));
  const manaCardByOracle = new Map(basic.manaAnalysis.cards.map((c) => [c.oracleId, c]));
  const commanderIds = new Set(basic.snapshot.commanders.map((c) => c.oracleId));
  const fineRoles = basic.capabilityFeatures.fineRoles ?? [];

  const fineByOracle = new Map<string, typeof fineRoles>();
  for (const fr of fineRoles) {
    const arr = fineByOracle.get(fr.oracleId) ?? [];
    arr.push(fr);
    fineByOracle.set(fr.oracleId, arr);
  }

  // ==================== 1. ACTIVE INTERACTION & DEFENSE ====================
  let activeInteractionCount = 0;
  let activeInteractionUnits = 0;
  let freeAndOneMvInteractionUnits = 0;
  let interactionMvWeightedSum = 0;
  let interactionInstantCount = 0;
  let counterspellUnits = 0;
  let counterspellCount = 0;
  let stackLockUnits = 0;
  let spotRemovalUnits = 0;
  let boardWipeUnits = 0;
  let staxHateUnits = 0;
  let stackProtectionUnits = 0;
  let permanentProtectionUnits = 0;

  const activeAxes = new Set<string>();

  for (const fact of basic.cardFacts) {
    if (!["main", "command"].includes(fact.zone)) continue;
    // Strip parenthetical reminder text so e.g. Split second reminder text ("players can't cast spells...")
    // is never misread as a Silence / Grand Abolisher stack lock!
    const text = stripReminderText(fact.faces.map((fc) => fc.oracleText ?? "").join("\n"));
    const fines = fineByOracle.get(fact.oracleId) ?? [];
    const effMv = getEffectiveInteractionMv(
      fact,
      manaCardByOracle.get(fact.oracleId)?.effectiveManaSpentFloor,
    );
    const instant = isInstantOrFlash(
      fact,
      fines.find((f) => f.majorCategory === "interaction")?.structuralTraits?.timing,
    );
    const isLandCard = fact.faces.some((fc) => fc.cardTypes.includes("Land"));
    const isFree = isFreeAlternativeCostCard(fact) || (!isLandCard && effMv <= 0.5);
    // Efficiency curve: sharply rewards 0-1 MV & free spells over 3-5 MV sorceries.
    const mvEff = Math.exp(-0.34 * Math.max(0, effMv - 1.0));
    const timingMult = instant ? 1.25 : 0.72;

    const isCounter = TRUE_COUNTER_RX.test(text);
    const isRedirect = STACK_REDIRECT_RX.test(text) && instant;
    const isStackLock = PROACTIVE_STACK_LOCK_RX.test(text);
    const isInstantBlinkProtect = instant && INSTANT_BLINK_PROTECT_RX.test(text);
    const isBoardWipe = TRUE_BOARD_WIPE_RX.test(text);
    const isSpotRemoval =
      !SELF_ONLY_MOVE_RX.test(text) &&
      TRUE_REMOVAL_RX.test(text) &&
      !(fact.faces[0]?.cardTypes.includes("Artifact") && /\bdeals\s+1\s+damage\s+to\s+you\b/i.test(text) && !/\btarget\b/i.test(text));
    const isStax = TRUE_STAX_RX.test(text);
    const isGyHate = GRAVEYARD_HATE_RX.test(text);
    const isDefensiveProt = DEFENSIVE_PROTECTION_RX.test(text);

    // Track stack protection & permanent protection for Resilience
    if (isCounter || isRedirect) {
      const u = fact.quantity * mvEff * (isFree ? 1.45 : 1.15) * (isCounter ? 1.1 : 0.95);
      stackProtectionUnits += u;
    } else if (isStackLock) {
      // Proactive stack locks (Silence, Orim's Chant, Grand Abolisher, Ranger-Captain, Rule of Law)
      // serve as premier non-blue stack protection when resolving win lines!
      const lockTiming = instant ? 1.25 : 1.05;
      const u = fact.quantity * mvEff * lockTiming * 1.18;
      stackProtectionUnits += u;
    } else if (isDefensiveProt) {
      const protMult = /\b(?:all\s+creatures\s+you\s+control|permanents?\s+you\s+control|spells?\s+you\s+cast|opponents?\s+can['’]t\s+cast)\b/i.test(
        text,
      )
        ? 1.25
        : 0.8;
      const u = fact.quantity * mvEff * (instant ? 1.2 : 0.72) * protMult;
      if (/\b(?:spells?\s+you\s+cast\s+can['’]t\s+be\s+countered|opponents?\s+can['’]t\s+cast)\b/i.test(text)) {
        stackProtectionUnits += u * 1.15;
      } else {
        permanentProtectionUnits += u;
      }
    }
    if (isInstantBlinkProtect) {
      permanentProtectionUnits += fact.quantity * mvEff * 1.15;
    }

    // Active disruption channels (strictly excludes pure permanent-protection equipment/auras!)
    let bestActiveUnit = 0;
    if (isCounter) {
      activeAxes.add("counterspell");
      const u = fact.quantity * mvEff * timingMult * (isFree ? 1.4 : 1.18);
      counterspellUnits += u;
      counterspellCount += fact.quantity;
      bestActiveUnit = Math.max(bestActiveUnit, u);
    }
    if (isRedirect) {
      activeAxes.add("counterspell");
      const u = fact.quantity * mvEff * timingMult * (isFree ? 1.3 : 1.0);
      counterspellUnits += u * 0.7;
      bestActiveUnit = Math.max(bestActiveUnit, u);
    }
    if (isStackLock) {
      activeAxes.add("stax");
      const lockTiming = instant ? 1.28 : 1.02;
      const u = fact.quantity * mvEff * lockTiming * 1.15;
      stackLockUnits += u;
      bestActiveUnit = Math.max(bestActiveUnit, u);
    }
    if (isSpotRemoval) {
      activeAxes.add("spot-removal");
      const exileBonus = /\bexile\s+target\b/i.test(text) ? 1.12 : 1.0;
      const broadTarget = /\b(?:nonland\s+permanent|any\s+permanent|artifact\s+or\s+enchantment|artifact,\s+creature,\s+or\s+enchantment)\b/i.test(
        text,
      )
        ? 1.15
        : 1.0;
      const u = fact.quantity * mvEff * timingMult * exileBonus * broadTarget;
      spotRemovalUnits += u;
      bestActiveUnit = Math.max(bestActiveUnit, u);
    }
    if (isBoardWipe) {
      activeAxes.add("board-wipe");
      // Board wipes have higher MV anchor (~3.5) than spot removal
      const wipeEff = Math.exp(-0.22 * Math.max(0, effMv - 3.0)) * (instant ? 1.25 : 0.85);
      const u = fact.quantity * wipeEff * 0.95;
      boardWipeUnits += u;
      bestActiveUnit = Math.max(bestActiveUnit, u);
    }
    if (isStax) {
      activeAxes.add("stax");
      const u = fact.quantity * Math.exp(-0.28 * Math.max(0, effMv - 1.5)) * 1.05;
      staxHateUnits += u;
      bestActiveUnit = Math.max(bestActiveUnit, u);
    }
    if (isGyHate) {
      activeAxes.add("graveyard-hate");
      const u = fact.quantity * mvEff * (instant ? 1.05 : 0.8) * 0.75;
      staxHateUnits += u * 0.6;
      bestActiveUnit = Math.max(bestActiveUnit, u);
    }

    if (bestActiveUnit > 0) {
      activeInteractionCount += fact.quantity;
      activeInteractionUnits += bestActiveUnit;
      interactionMvWeightedSum += effMv * fact.quantity;
      if (instant) interactionInstantCount += fact.quantity;
      if (effMv <= 1.25) {
        freeAndOneMvInteractionUnits += bestActiveUnit * (isFree ? 1.25 : 1.0);
      }
    }
  }

  const interactionEffectiveAvgMv =
    activeInteractionCount > 0 ? interactionMvWeightedSum / activeInteractionCount : 4.5;
  const interactionInstantRatio =
    activeInteractionCount > 0 ? clamp01(interactionInstantCount / activeInteractionCount) : 0;

  // ==================== 2. TRUE RECURSION ====================
  let trueRecursionUnits = 0;
  for (const fact of basic.cardFacts) {
    if (!["main", "command"].includes(fact.zone)) continue;
    // Strip parenthetical reminder text so e.g. Split second reminder text ("players can't cast spells...")
    // is never misread as a Silence / Grand Abolisher stack lock!
    const text = stripReminderText(fact.faces.map((fc) => fc.oracleText ?? "").join("\n"));
    const isRec =
      RECURSION_RX.test(text) ||
      basic.capabilityFeatures.roles.some(
        (r) => r.oracleId === fact.oracleId && r.status === "confirmed" && r.role === "recursion",
      );
    if (!isRec) continue;
    const mv = getEffectiveInteractionMv(
      fact,
      manaCardByOracle.get(fact.oracleId)?.effectiveManaSpentFloor,
    );
    const mvWeight = Math.exp(-0.28 * Math.max(0, mv - 1.5));
    const toBattlefield = /\bonto\s+the\s+battlefield\b|\bcast\s+[^.\n]*from\s+your\s+graveyard\b/i.test(
      text,
    )
      ? 1.2
      : 0.9;
    trueRecursionUnits += fact.quantity * mvWeight * toBattlefield;
  }

  // ==================== 3. TUTOR STRATIFICATION (BREADTH x EFFICIENCY) ====================
  const hasHighLeverageUtilityLand = basic.cardFacts.some((f) => {
    if (f.zone !== "main" || !f.faces[0]?.cardTypes.includes("Land")) return false;
    const txt = f.faces.map((fc) => fc.oracleText ?? "").join("\n");
    return (
      Boolean(classifyFastManaLand(f)) ||
      /\badd\b[^.\n]*(?:\bfor\s+each\b|\bdevotion\b)/i.test(txt) ||
      /\byou\s+win\s+the\s+game\b/i.test(txt)
    );
  });

  let universalTutorCount = 0;
  let broadNonlandTutorCount = 0;
  let narrowNonlandTutorCount = 0;
  let utilityLandTutorCount = 0;
  let weightedTrueTutorUnits = 0;
  let nonlandTutorRecoveryUnits = 0;
  const tutorableOracleIds = new Set<string>();
  const tutorBestByOracle = new Map<
    string,
    { tier: "universal" | "broad" | "narrow" | "utility-land"; units: number; recUnits: number }
  >();

  const totalNonlands = Math.max(
    1,
    basic.cardFacts
      .filter((f) => f.zone === "main" && !f.faces[0]?.cardTypes.includes("Land"))
      .reduce((s, f) => s + f.quantity, 0),
  );

  for (const pool of basic.staticSearchPools) {
    if (
      (pool.status !== "exact" && pool.status !== "typed-upper-bound") ||
      !pool.candidateOracleIds?.length
    )
      continue;
    const qual = (pool.qualifier ?? "").toLowerCase();
    if (/\btargeted permanent controller|opponent's library\b/i.test(qual)) continue;
    const sourceFact = factByOracle.get(pool.oracleId);
    if (!sourceFact || !["main", "command"].includes(sourceFact.zone)) continue;
    const sourceText = sourceFact.faces.map((fc) => fc.oracleText ?? "").join("\n");
    const isLandSource = Boolean(sourceFact.faces[0]?.cardTypes.includes("Land"));

    const candidates = pool.candidateOracleIds
      .map((id) => factByOracle.get(id))
      .filter((f): f is NonNullable<typeof f> => Boolean(f));
    const nonlandCandidates = candidates.filter((c) => !c.faces[0]?.cardTypes.includes("Land"));
    const isBasicFetchland =
      isLandSource &&
      nonlandCandidates.length === 0 &&
      /\b(?:plains|island|swamp|mountain|forest)\b/i.test(sourceText);
    if (isBasicFetchland) continue;

    // Skip basic-land ramp (Three Visits, Nature's Lore, Cultivate, Rampant Growth)
    const hasUtilityNonbasicLand = candidates.some(
      (c) =>
        c.faces[0]?.cardTypes.includes("Land") &&
        !c.faces[0]?.supertypes.includes("Basic") &&
        !(c.faces[0]?.subtypes ?? []).every((st) =>
          ["Plains", "Island", "Swamp", "Mountain", "Forest"].includes(st),
        ),
    );
    if (nonlandCandidates.length === 0 && !hasUtilityNonbasicLand) continue;

    for (const id of pool.candidateOracleIds) tutorableOracleIds.add(id);

    const effMv = getEffectiveInteractionMv(
      sourceFact,
      manaCardByOracle.get(pool.oracleId)?.effectiveManaSpentFloor,
    );
    const instant = isInstantOrFlash(sourceFact);
    const toBattlefield = /\bonto\s+the\s+battlefield\b/i.test(sourceText);
    const toTop = /\btop\s+of\s+(?:your|their)\s+library\b/i.test(sourceText) && !/\binto\s+your\s+hand\b/i.test(sourceText);
    const mvFactor = Math.exp(-0.32 * Math.max(0, effMv - 1.0));
    const destFactor = toBattlefield ? 1.25 : toTop ? 0.92 : 1.05;
    const speedFactor = instant ? 1.18 : 0.96;
    const cmdBonus = commanderIds.has(pool.oracleId) ? 1.55 : 1.0;

    if (nonlandCandidates.length > 0) {
      const nonlandCoverage = clamp01(nonlandCandidates.length / totalNonlands);
      const isUniversal = nonlandCoverage >= 0.72 || pool.candidateOracleIds.length >= 60;
      const isBroad = !isUniversal && (nonlandCandidates.length >= 14 || nonlandCoverage >= 0.22);
      const tier = isUniversal ? "universal" : isBroad ? "broad" : "narrow";
      const breadthWeight = isUniversal
        ? 1.25
        : isBroad
          ? 0.72 + 0.35 * clamp01((nonlandCoverage - 0.2) / 0.5)
          : 0.32 + 0.25 * clamp01(nonlandCandidates.length / 12);
      const units = sourceFact.quantity * mvFactor * destFactor * speedFactor * breadthWeight * cmdBonus;
      const recUnits = units * (isUniversal ? 0.75 : isBroad ? 0.5 : 0.25);
      const prev = tutorBestByOracle.get(pool.oracleId);
      if (!prev || units > prev.units) {
        tutorBestByOracle.set(pool.oracleId, { tier, units, recUnits });
      }
    } else if (hasUtilityNonbasicLand) {
      // Utility-land tutors (Crop Rotation, Sylvan Scrying, Expedition Map vs Gate searchers):
      // Only high-impact if deck actually runs high-leverage utility lands (Cradle/Tomb/Maze's End);
      // never contributes to nonland recovery resilience!
      const isNarrowSubtypeLand = /\bgate\b|\bdesert\b|\bcave\b|\bsphere\b/i.test(sourceText);
      const landBreadth = isNarrowSubtypeLand
        ? 0.16
        : hasHighLeverageUtilityLand
          ? 0.58
          : 0.24;
      const units = sourceFact.quantity * mvFactor * destFactor * speedFactor * landBreadth;
      const prev = tutorBestByOracle.get(pool.oracleId);
      if (!prev || units > prev.units) {
        tutorBestByOracle.set(pool.oracleId, { tier: "utility-land", units, recUnits: 0 });
      }
    }
  }

  let utilityLandUnitsRaw = 0;
  for (const entry of tutorBestByOracle.values()) {
    if (entry.tier === "universal") {
      universalTutorCount += 1;
      weightedTrueTutorUnits += entry.units;
      nonlandTutorRecoveryUnits += entry.recUnits;
    } else if (entry.tier === "broad") {
      broadNonlandTutorCount += 1;
      weightedTrueTutorUnits += entry.units;
      nonlandTutorRecoveryUnits += entry.recUnits;
    } else if (entry.tier === "narrow") {
      narrowNonlandTutorCount += 1;
      weightedTrueTutorUnits += entry.units;
      nonlandTutorRecoveryUnits += entry.recUnits;
    } else {
      utilityLandTutorCount += 1;
      utilityLandUnitsRaw += entry.units;
    }
  }
  // Cap total utility-land tutor contribution so 16 gate searchers never outscore true nonland tutors.
  weightedTrueTutorUnits += Math.min(2.2, utilityLandUnitsRaw);

  // ==================== 4. DRAW, SELECTION & COMMANDER-ZONE ENGINES ====================
  let netDrawUnits = 0;
  let repeatableDrawUnits = 0;
  let opponentDrivenDrawUnits = 0;
  let filteringSelectionUnits = 0;
  let commanderZoneDrawUnits = 0;
  let hasCommandZoneManaSinkOutlet = false;
  let hasCommandZoneEtbOutlet = false;
  let hasCommandZoneCheatEngine = false;
  let hasCommandZoneRepeatableTutorToBattlefield = false;

  for (const fact of basic.cardFacts) {
    if (!["main", "command"].includes(fact.zone)) continue;
    // Strip parenthetical reminder text so e.g. Split second reminder text ("players can't cast spells...")
    // is never misread as a Silence / Grand Abolisher stack lock!
    const text = stripReminderText(fact.faces.map((fc) => fc.oracleText ?? "").join("\n"));
    const isCmd = fact.zone === "command";
    const fines = (fineByOracle.get(fact.oracleId) ?? []).filter(
      (f) => f.majorCategory === "draw-selection",
    );
    const hasDrawRole =
      fines.length > 0 ||
      basic.capabilityFeatures.roles.some(
        (r) => r.oracleId === fact.oracleId && r.role === "draw-selection",
      ) ||
      BURST_LIFE_OR_TOP_CARD_ADVANTAGE_RX.test(text);

    // Check command-zone unbounded mana-sink outlet, ETB win/value outlet, and free-cast/reanimation/cheat engines
    if (isCmd) {
      const lines = text.split("\n");
      for (const line of lines) {
        const colonIdx = line.indexOf(":");
        const costPart = colonIdx >= 0 ? line.slice(0, colonIdx) : line;
        if (
          UNBOUNDED_MANA_SINK_LINE_RX.test(line) &&
          !/\{T\}|once\s+each\s+turn|sacrifice|discard/i.test(costPart) &&
          !/once\s+each\s+turn/i.test(line)
        ) {
          hasCommandZoneManaSinkOutlet = true;
        }
      }
      if (CMD_REPEATABLE_TUTOR_TO_BF_RX.test(text) && !LAND_ONLY_SEARCH_RX.test(text)) {
        hasCommandZoneRepeatableTutorToBattlefield = true;
        // If staticSearchPools couldn't resolve a target-dependent command-zone tutor (e.g. Arcum Dagsson),
        // credit it once as a broad command-zone tutor without double-counting already-pooled commanders.
        if (!tutorBestByOracle.has(fact.oracleId)) {
          broadNonlandTutorCount += 1;
          weightedTrueTutorUnits += 2.2;
          nonlandTutorRecoveryUnits += 1.1;
        }
      }
      if (CMD_FREE_CAST_OR_CHEAT_RX.test(text)) {
        hasCommandZoneCheatEngine = true;
        // Command-zone free-cast / discover / reanimate / library-dig cheats act as guaranteed card advantage!
        const cmdCheatMv = getCurveDisplayCost(fact).manaValue;
        const cheatBonus = cmdCheatMv <= 4 ? 2.2 : cmdCheatMv <= 6 ? 1.7 : 1.45;
        commanderZoneDrawUnits += cheatBonus;
        netDrawUnits += cheatBonus;
        repeatableDrawUnits += cheatBonus * 0.85;
      }
      if (CMD_ETB_WIN_OR_VALUE_OUTLET_RX.test(text)) {
        hasCommandZoneEtbOutlet = true;
      }
    }

    if (!hasDrawRole) continue;

    // Recognize elite life-for-cards / library-cast engines (Ad Nauseam, Necropotence, Bolas's Citadel, Mystic Forge)
    // that don't use the literal verb "draw".
    if (BURST_LIFE_OR_TOP_CARD_ADVANTAGE_RX.test(text) && !/\bdraw\b/i.test(text)) {
      const effMvBurst = getEffectiveInteractionMv(
        fact,
        manaCardByOracle.get(fact.oracleId)?.effectiveManaSpentFloor,
      );
      const burstMvW = Math.exp(-0.18 * Math.max(0, effMvBurst - 2.5));
      const u = fact.quantity * burstMvW * 2.35 * (isCmd ? 1.8 : 1.0);
      netDrawUnits += u;
      repeatableDrawUnits += u;
      opponentDrivenDrawUnits += u * 0.7;
      if (isCmd) commanderZoneDrawUnits += u;
      continue;
    }

    const isLand = fact.faces[0]?.cardTypes.includes("Land");
    const isCyclingOnly =
      CYCLING_ONLY_RX.test(text) &&
      !/\b(?:whenever|when|at\s+the\s+beginning|draw\s+(?:two|three|four|x|\d+))\b/i.test(
        text.replace(/\bcycling\b[^\n]*/gi, ""),
      );
    const isZeroNetBrainstorm = ZERO_NET_BRAINSTORM_RX.test(text);
    const effMv = getEffectiveInteractionMv(
      fact,
      manaCardByOracle.get(fact.oracleId)?.effectiveManaSpentFloor,
    );
    const mvWeight = Math.exp(-0.22 * Math.max(0, effMv - 1.5));

    // Pure cycling lands or Brainstorm/Brainsurge -> velocity/filtering, NOT heavy net hand replenishment!
    if (isCyclingOnly) {
      filteringSelectionUnits += fact.quantity * (isLand ? 0.35 : 0.45);
      continue;
    }
    if (isZeroNetBrainstorm) {
      filteringSelectionUnits += fact.quantity * mvWeight * 1.15;
      netDrawUnits += fact.quantity * mvWeight * 0.25;
      continue;
    }

    const isPureFilter =
      fines.length > 0 &&
      fines.every((e) => e.structuralTraits?.drawQuality === "pure-topdeck-selection");
    if (isPureFilter) {
      const rep = fines.some((e) => e.repeatable);
      const u = fact.quantity * mvWeight * (rep ? 0.85 : 0.45) * (isCmd ? 2.0 : 1.0);
      filteringSelectionUnits += u;
      if (isCmd) commanderZoneDrawUnits += u * 0.6;
      continue;
    }

    const isOppDriven =
      fines.some((e) => e.structuralTraits?.agency === "opponent-driven" && e.repeatable) ||
      OPPONENT_TRIGGER_DRAW_RX.test(text);
    const repeatable =
      fines.some((e) => e.repeatable) ||
      basic.capabilityFeatures.roles.some(
        (r) => r.oracleId === fact.oracleId && r.role === "draw-selection" && r.repeatable,
      );
    const selTrait = fines.find((e) => e.structuralTraits?.drawQuality === "selection-plus-draw")
      ?.structuralTraits;
    const selBoost = selTrait
      ? computeSelectionQualityMultiplier(selTrait.lookDepth ?? 0, selTrait.cardsToHand ?? 0)
      : 1.0;

    // 4-player opponent-triggered engines (Rhystic Study, Mystic Remora, Esper Sentinel, Faerie Mastermind)
    // and guaranteed command-zone repeatable draw engines (Thrasios, Tymna, Kraum, Talion, Tivit, Elminster)
    // receive objective pod/access multipliers instead of being outscored by 1-shot cantrips!
    if (isOppDriven && repeatable) {
      const u = fact.quantity * mvWeight * 2.45 * (isCmd ? 1.85 : 1.0);
      netDrawUnits += u;
      repeatableDrawUnits += u;
      opponentDrivenDrawUnits += u;
      if (isCmd) commanderZoneDrawUnits += u;
    } else if (repeatable) {
      // Command-zone repeatable draw engine is guaranteed 100% access every game; weight by cast MV (not cast+activation sum)
      const cmdAccessMult = isCmd ? (effMv <= 2 ? 3.2 : effMv <= 4 ? 2.4 : 1.7) : 1.0;
      const u = fact.quantity * mvWeight * 1.25 * selBoost * cmdAccessMult;
      netDrawUnits += u;
      repeatableDrawUnits += u;
      if (isCmd) commanderZoneDrawUnits += u;
    } else {
      // One-shot draw/cantrip: distinguish real card advantage (net >= +1) vs 1-for-1 cantrip
      const isWheelOrBigDraw = /\bdraw\s+(?:three|four|five|six|seven|x|[3-9])\s+cards?\b|\bdiscard\s+your\s+hand\b/i.test(
        text,
      );
      const isDrawTwo = /\bdraw\s+two\s+cards?\b/i.test(text);
      if (isWheelOrBigDraw) {
        netDrawUnits += fact.quantity * mvWeight * 1.15 * selBoost;
        filteringSelectionUnits += fact.quantity * mvWeight * 0.45;
      } else if (isDrawTwo) {
        netDrawUnits += fact.quantity * mvWeight * 0.85 * selBoost;
        filteringSelectionUnits += fact.quantity * mvWeight * 0.35;
      } else {
        // 1-for-1 cantrip: primarily filtering/velocity, minimal net replenishment
        filteringSelectionUnits += fact.quantity * mvWeight * 0.85 * selBoost;
        netDrawUnits += fact.quantity * mvWeight * 0.25;
      }
    }
  }

  // ==================== 5. RAMP (FAST BURST vs SUSTAINED) ====================
  let sustainedRampUnits = 0;
  const seenRamp = new Set<string>();
  for (const p of basic.capabilityFeatures.manaProducers) {
    const fact = factByOracle.get(p.oracleId);
    if (!fact || !["main", "command"].includes(fact.zone)) continue;
    if (fact.faces[0]?.cardTypes.includes("Land")) continue;
    const text = fact.faces.map((fc) => fc.oracleText ?? "").join("\n");
    if (OPPONENT_GRANT_RAMP_RX.test(text)) continue;
    seenRamp.add(p.oracleId);
    if (p.consumesSource) continue; // One-shot rituals belong to burst, not sustained!
    const mv = p.manaValue;
    const mvW = mv === 0 ? 1.85 : mv === 1 ? 1.35 : mv === 2 ? 0.85 : mv === 3 ? 0.48 : 0.25;
    const netW = p.netManaAmount >= 2 ? 1.55 : 1.0;
    sustainedRampUnits += p.quantity * mvW * netW;
  }
  for (const r of basic.capabilityFeatures.roles) {
    if (r.role !== "mana-acceleration" || seenRamp.has(r.oracleId)) continue;
    const fact = factByOracle.get(r.oracleId);
    if (!fact || !["main", "command"].includes(fact.zone)) continue;
    if (fact.faces[0]?.cardTypes.includes("Land")) continue;
    const text = fact.faces.map((fc) => fc.oracleText ?? "").join("\n");
    if (OPPONENT_GRANT_RAMP_RX.test(text)) continue;
    seenRamp.add(r.oracleId);
    const mv = getEffectiveCastableCost(fact).manaValue;
    const mvW = mv <= 1 ? 1.25 : mv === 2 ? 0.85 : mv === 3 ? 0.45 : 0.22;
    sustainedRampUnits += fact.quantity * mvW;
  }
  // Add fast-mana lands & scaling multi-mana lands into sustained ramp too!
  sustainedRampUnits += horizon.fastManaWeightedScore * 0.35;

  const commanderMvs = basic.snapshot.commanders.map((c) => getEffectiveCastableCost(c).manaValue);
  const minCommanderMv = commanderMvs.length > 0 ? Math.min(...commanderMvs) : 4;
  const hasZeroMvCommander = minCommanderMv === 0;

  return {
    policyVersion: ROLE_SIGNAL_CLEANUP_POLICY.version,
    activeInteractionCount,
    activeInteractionUnits: round4(activeInteractionUnits),
    freeAndOneMvInteractionUnits: round4(freeAndOneMvInteractionUnits),
    interactionEffectiveAvgMv: round4(interactionEffectiveAvgMv),
    interactionInstantRatio: round4(interactionInstantRatio),
    counterspellUnits: round4(counterspellUnits),
    counterspellCount,
    stackLockUnits: round4(stackLockUnits),
    spotRemovalUnits: round4(spotRemovalUnits),
    boardWipeUnits: round4(boardWipeUnits),
    staxHateUnits: round4(staxHateUnits),
    activeDisruptionAxes: activeAxes.size,

    stackProtectionUnits: round4(stackProtectionUnits),
    permanentProtectionUnits: round4(permanentProtectionUnits),
    trueRecursionUnits: round4(trueRecursionUnits),
    nonlandTutorRecoveryUnits: round4(nonlandTutorRecoveryUnits),

    universalTutorCount,
    broadNonlandTutorCount,
    narrowNonlandTutorCount,
    utilityLandTutorCount,
    weightedTrueTutorUnits: round4(weightedTrueTutorUnits),
    tutorableOracleIds,

    netDrawUnits: round4(netDrawUnits),
    repeatableDrawUnits: round4(repeatableDrawUnits),
    opponentDrivenDrawUnits: round4(opponentDrivenDrawUnits),
    filteringSelectionUnits: round4(filteringSelectionUnits),
    commanderZoneDrawUnits: round4(commanderZoneDrawUnits),
    hasCommandZoneManaSinkOutlet,
    hasCommandZoneEtbOutlet,
    hasCommandZoneCheatEngine,
    hasCommandZoneRepeatableTutorToBattlefield,
    hasZeroMvCommander,
    minCommanderMv,

    fastManaBurstUnits: round4(horizon.fastManaWeightedScore),
    sustainedRampUnits: round4(sustainedRampUnits),
  };
}
