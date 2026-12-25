import {
  normalizeRulesPunctuation,
  stripQuotedText,
  stripReminderText,
} from "./cr-text-utils";
import {
  analyzeCardFaces,
  type MultifaceCardInput,
} from "./cr-709-712-715-multiface";
import {
  isProtectedThemeLand,
  type DeckLandSubtypeThemeDetection,
  type LandRuleCardLike,
} from "./cr-205-types";
import { extractCardMechanics, lookupCrMechanic } from "./cr-mechanics-registry";

export type LandEntrySpeed = "untapped" | "always-tapped" | "conditional-tapped";

export type LandTempoRole =
  | "untapped"
  | "conditional-tapped"
  | "vanilla-tapped"
  | "utility-tapped"
  | "synergy-tapped";

export type LandEntryProfile = {
  speed: LandEntrySpeed;
  /** Expected probability that this land enters tapped in a 4-player 40-life Commander pod. */
  tappedWeight: number;
  isGate: boolean;
  /** CR 614.1c: enters with counters, enters as a copy, or "As this land enters, choose ...". */
  hasCr6141cEntryModification: boolean;
};

export type LandAbilityCardInput = MultifaceCardInput &
  LandRuleCardLike & {
    producedMana?: readonly string[] | null;
    produced_mana?: readonly string[] | null;
    keywords?: readonly string[] | null;
  };

/**
 * CR 614.1c entry-modification check (distinct from CR 614.1d "enters tapped"):
 * - Enters with counters (`enters [tapped] with ... counter`)
 * - Enters as a copy (`as a copy of`)
 * - Enters with an active choice (`As this land enters, choose ...`)
 */
export function hasCr6141cEntryModification(rawOracleText: string): boolean {
  const cleaned = normalizeRulesPunctuation(stripReminderText(rawOracleText));
  if (!cleaned) return false;
  if (/\benters?(?:\s+the\s+battlefield)?(?:\s+tapped)?\s+as\s+a\s+copy\s+of\b/i.test(cleaned)) {
    return true;
  }
  if (
    /\benters?(?:\s+the\s+battlefield)?(?:\s+tapped)?\s+with\s+(?:a|an|one|two|three|four|five|six|seven|eight|nine|ten|x|\d+)\s+[^.\n]*\bcounters?\b/i.test(
      cleaned,
    )
  ) {
    return true;
  }
  if (/\bas\s+(?:this\s+land|[a-z0-9,'’ -]+)\s+enters(?:\s+the\s+battlefield)?,\s*choose\b/i.test(cleaned)) {
    return true;
  }
  return false;
}

/**
 * CR 614.1d pure "enters tapped" replacement line (with no extra counters/copy/effects).
 * Example: "This land enters tapped." / "Azorius Guildgate enters the battlefield tapped."
 */
export function isPureEntersTappedLine(line: string): boolean {
  const cleaned = normalizeRulesPunctuation(stripReminderText(line)).trim();
  if (!cleaned) return false;
  return /^(?:this\s+land|it|[a-z0-9,' -]+)\s+enters?(?:\s+the\s+battlefield)?\s+tapped\.?$/i.test(
    cleaned,
  );
}

/**
 * Optional gainland / pure-drawback ETB trigger allowed on a vanilla tapland:
 * - Gainlands: "When this land enters, you gain 1 life." (or 2 life, or "When ~ enters, you gain 1 life.")
 * - Pure-drawback sacrifice-unless-pay ETBs (Rupture Spire / Gateway Plaza / Transguild Promenade / Public Thoroughfare):
 *   paying mana or tapping another permanent just to keep the land is strictly a downside, NOT functional utility.
 */
export function isVanillaTaplandEtbLine(line: string): boolean {
  const cleaned = normalizeRulesPunctuation(stripReminderText(line)).trim();
  if (!cleaned) return false;
  if (
    /^when\s+(?:this\s+land|[a-z0-9,' -]+)\s+enters(?:\s+the\s+battlefield)?,\s*you\s+gain\s+1\s+life\.?$/i.test(
      cleaned,
    )
  ) {
    return true;
  }
  if (
    /^when\s+(?:this\s+land|[a-z0-9,' -]+)\s+enters(?:\s+the\s+battlefield)?,\s*sacrifice\s+(?:it|this\s+land)\s+unless\s+you\s+(?:pay\s+(?:\{[^}]+\}|1\s+life)|tap\s+an\s+untapped\b)/i.test(
      cleaned,
    )
  ) {
    return true;
  }
  return false;
}

/**
 * CR 605.1a fixed single-mana ability check for structural vanilla-tapland exclusion:
 * Matches ONLY `{T}: Add <exactly 1 fixed mana>` (e.g. `{T}: Add {C}.`, `{T}: Add {U} or {B}.`,
 * `{T}: Add {W}, {U}, or {B}.`, `{T}: Add one mana of any color.`).
 * Strictly EXCLUDES:
 * - Scaling mana (`for each`, e.g. Cloudpost, Cabal Coffers, Nykthos)
 * - Multi-mana production (`Add {G}{U}`, `Add two mana`, bounce lands like Simic Growth Chamber)
 * - Additional costs (`{1}, {T}:`, `Sacrifice ...:`, `Remove a ... counter:`, `Pay 1 life:`)
 * - Conditional or bonus clauses (`If you ...`, `Spend this mana only ...` with bonuses, `Scry`, etc.)
 */
export function isSimpleSingleManaAbility(line: string): boolean {
  const cleaned = normalizeRulesPunctuation(stripReminderText(line)).trim();
  if (!cleaned) return false;

  const colonIdx = cleaned.indexOf(":");
  if (colonIdx <= 0) return false;

  const costPart = cleaned.slice(0, colonIdx).trim();
  const effectPart = cleaned.slice(colonIdx + 1).trim();

  // Cost must be strictly `{T}` (no extra mana, sacrifice, counter removal, or life payment)
  if (!/^\{T\}$/i.test(costPart)) return false;

  // Reject scaling, conditional bonuses, extra sentences, or secondary riders
  if (
    /\bfor\s+each\b|\bif\s+you\b|\bunless\b|\bthen\b|\bwhenever\b|\bwhen\b|\bdraw\b|\bscry\b|\bsurveil\b|\bput\b|\bcreate\b|\bgain\b|\blose\b|\bdeal\b|\bcan't\s+be\s+countered\b/i.test(
      effectPart,
    )
  ) {
    return false;
  }

  // Case 1: `{T}: Add {X}.` or `{T}: Add {X} or {Y}.` or `{T}: Add {X}, {Y}, or {Z}.` (each alternative strictly 1 symbol)
  const symbolChoiceRx =
    /^add\s+\{[WUBRGC]\}(?:,\s*\{[WUBRGC]\})*(?:,?\s+or\s+\{[WUBRGC]\})?\.?$/i;
  if (symbolChoiceRx.test(effectPart)) {
    return true;
  }

  // Case 2: `{T}: Add one mana of any color.` (or `any color in your commander's color identity`, etc.)
  const anyOneColorRx =
    /^add\s+one\s+mana\s+of\s+any\s+color(?:\s+that\s+a\s+land\s+(?:an\s+opponent|you)\s+controls?\s+could\s+produce|\s+in\s+your\s+commander's\s+color\s+identity)?\.?$/i;
  if (anyOneColorRx.test(effectPart)) {
    return true;
  }

  return false;
}

/** Check whether a land card is a fetchland (searches library for land(s) and produces no mana directly). */
export function isFetchLandCard(card: LandAbilityCardInput): boolean {
  const faceAnalysis = analyzeCardFaces(card);
  const text = faceAnalysis.frontFace.oracleText;
  const produced = card.producedMana ?? card.produced_mana ?? [];
  return (
    /search your library for an? .*?(?:Plains|Island|Swamp|Mountain|Forest|basic land)/i.test(
      text,
    ) && produced.length === 0
  );
}

/**
 * Classify a land's inherent entry speed (CR 614.1d + CR 614.1c) from its actual land face
 * (handling MDFC back faces, sentence-scoped conditions, Crowd lands, Shock/Bolt lands, Snarls, Fabled Passage).
 */
export function classifyLandEntryProfile(card: LandAbilityCardInput): LandEntryProfile {
  const analysis = analyzeCardFaces(card);
  const landFace = analysis.landFace ?? analysis.frontFace;
  const rawText = landFace.oracleText || card.oracleText || card.oracle_text || "";
  const typeLine = (landFace.typeLine || card.typeLine || card.type_line || "").toLowerCase();
  const isGate = /\bgate\b/.test(typeLine);
  const hasCr6141c = hasCr6141cEntryModification(rawText);

  const sentences = normalizeRulesPunctuation(rawText)
    .split(/(?<=[.!?])\s+|\r?\n/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  const isFetch = isFetchLandCard(card);
  const tappedSentenceIndices: number[] = [];
  for (let i = 0; i < sentences.length; i += 1) {
    const s = sentences[i];
    if (
      /\benter(?:s)?(?:\s+the\s+battlefield)?\s+tapped\b/.test(s) ||
      (isFetch && /\bonto\s+the\s+battlefield\s+tapped\b/.test(s))
    ) {
      tappedSentenceIndices.push(i);
    }
  }

  if (tappedSentenceIndices.length === 0) {
    return {
      speed: "untapped",
      tappedWeight: 0,
      isGate,
      hasCr6141cEntryModification: hasCr6141c,
    };
  }

  const relevantClauses = tappedSentenceIndices
    .map((idx) => {
      const cur = sentences[idx];
      const prev = idx > 0 && /^(?:if you don't|otherwise)\b/.test(cur) ? sentences[idx - 1] : "";
      const next =
        idx + 1 < sentences.length && /\buntap\s+that\s+land\b/.test(sentences[idx + 1])
          ? sentences[idx + 1]
          : "";
      return `${prev} ${cur} ${next}`.trim();
    })
    .join(" ");

  if (/\btwo\s+or\s+more\s+opponents\b/.test(relevantClauses)) {
    return {
      speed: "untapped",
      tappedWeight: 0,
      isGate,
      hasCr6141cEntryModification: hasCr6141c,
    };
  }

  if (
    /\byou\s+may\s+pay\s+\d+\s+life\b|\bunless\s+you\s+pay\s+\d+\s+life\b/.test(relevantClauses)
  ) {
    return {
      speed: "conditional-tapped",
      tappedWeight: 0.1,
      isGate,
      hasCr6141cEntryModification: hasCr6141c,
    };
  }

  if (
    /\bunless\b|\bif\s+you\s+control\b|\breveal\s+an?\b|\buntap\s+that\s+land\b/.test(
      relevantClauses,
    )
  ) {
    return {
      speed: "conditional-tapped",
      tappedWeight: 0.45,
      isGate,
      hasCr6141cEntryModification: hasCr6141c,
    };
  }

  return {
    speed: "always-tapped",
    tappedWeight: 1.0,
    isGate,
    hasCr6141cEntryModification: hasCr6141c,
  };
}

/**
 * CR structural exclusion classifier for land tempo & functional role:
 *
 * A land with `speed === "always-tapped"` is classified as `"vanilla-tapped"` IF AND ONLY IF:
 * 1. Not an MDFC spell-land (`!analysis.isMdfcBackLand && !analysis.isModalSpellLand`);
 * 2. No copy replacement / CR 614.1c counter or choice entry modification;
 * 3. No non-trivial keywords in `card.keywords` (e.g. Cycling, Indestructible, Hexproof, Hideaway, etc.);
 * 4. Every non-empty reminder-stripped ability line on the land face is strictly one of:
 *    - CR 614.1d pure enters-tapped replacement (`isPureEntersTappedLine`),
 *    - CR 605.1a fixed single-mana ability (`isSimpleSingleManaAbility`), or
 *    - Optional gainland / pure-drawback ETB (`isVanillaTaplandEtbLine`).
 *
 * Any always-tapped land failing ANY of (1)–(4) is automatically classified as `"utility-tapped"`
 * without maintaining any brittle keyword allowlist.
 *
 * When deck context (`deckThemes` or `isFocusedSynergyFuel`) marks a vanilla-tapped land as part of
 * an active CR 205.3i land-subtype theme or focused synergy group, it upgrades to `"synergy-tapped"`.
 */
export function classifyLandTempoRole(
  card: LandAbilityCardInput,
  options?: {
    deckThemes?: DeckLandSubtypeThemeDetection;
    isFocusedSynergyFuel?: boolean;
  },
): LandTempoRole {
  const analysis = analyzeCardFaces(card);
  if (!analysis.frontIsLand && !analysis.isMdfcBackLand) {
    return "untapped";
  }

  const entry = classifyLandEntryProfile(card);
  if (entry.speed === "untapped") return "untapped";
  if (entry.speed === "conditional-tapped") return "conditional-tapped";

  // From here on, entry.speed === "always-tapped".
  // Check structural exclusion criteria (1)-(4):
  const isVanilla = isStructurallyVanillaAlwaysTappedLand(card, analysis, entry);

  if (!isVanilla) {
    return "utility-tapped";
  }

  // Upgrade vanilla-tapped to synergy-tapped when protected by a CR 205.3i land theme or focused synergy fuel.
  if (
    options?.isFocusedSynergyFuel ||
    (options?.deckThemes && isProtectedThemeLand(card, options.deckThemes))
  ) {
    return "synergy-tapped";
  }

  return "vanilla-tapped";
}

function isStructurallyVanillaAlwaysTappedLand(
  card: LandAbilityCardInput,
  analysis: ReturnType<typeof analyzeCardFaces>,
  entry: LandEntryProfile,
): boolean {
  // 1. MDFC spell-lands or multi-face nonland/land modals always provide modal utility.
  if (analysis.isMdfcBackLand || analysis.isModalSpellLand) return false;

  // 2. CR 614.1c (counters, copy-on-entry, choose color/type) -> utility.
  if (entry.hasCr6141cEntryModification) return false;

  // 3. Any keyword in `card.keywords` or registered land-utility mechanic (CR 702/701/207.2c) -> utility.
  const keywords = (card.keywords ?? []).map((k) => k.trim()).filter(Boolean);
  if (keywords.length > 0) return false;
  const extractedMechanics = extractCardMechanics(card);
  if (extractedMechanics.some((m) => lookupCrMechanic(m.id)?.isLandUtilityMechanic)) {
    return false;
  }

  // 4. Inspect every reminder-stripped ability line on the land face.
  //    Split both on newlines and on inline ability boundaries (e.g. "This land enters tapped. {T}: Add {W} or {U}.")
  //    so compact single-line fixtures behave identically to newline-delimited Scryfall oracle text.
  const landFace = analysis.landFace ?? analysis.frontFace;
  const rawText = landFace.oracleText || card.oracleText || card.oracle_text || "";
  const lines = rawText
    .split(/\r?\n/)
    .flatMap((line) =>
      stripQuotedText(stripReminderText(line))
        .trim()
        .split(/(?<=\.)\s+(?=\{T\}\s*:|When\s+|This\s+land\s+)/i),
    )
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  // If a tapped land has no remaining lines (e.g. basic-subtype dual tapland where mana is reminder-only like Snow Duals),
  // it is vanilla (unless protected by Snow theme in caller).
  for (const line of lines) {
    if (
      isPureEntersTappedLine(line) ||
      isSimpleSingleManaAbility(line) ||
      isVanillaTaplandEtbLine(line)
    ) {
      continue;
    }
    // Any other static, triggered, or activated line (e.g. manland animation, sacrifice draw, graveyard hate,
    // bounce land, ping opponent, storage, spell-cost reduction, tutor, fetch, etc.) -> utility-tapped!
    return false;
  }

  return true;
}

/** True when a land card unconditionally enters tapped (CR 614.1d). */
export function isAlwaysTappedLand(card: LandAbilityCardInput): boolean {
  const analysis = analyzeCardFaces(card);
  if (!analysis.frontIsLand && !analysis.isMdfcBackLand) return false;
  return classifyLandEntryProfile(card).speed === "always-tapped";
}

/**
 * True when an always-tapped land provides real functional utility (CR structural exclusion)
 * rather than being a vanilla tapland.
 */
export function isUtilityAlwaysTappedLand(card: LandAbilityCardInput): boolean {
  return classifyLandTempoRole(card) === "utility-tapped";
}
