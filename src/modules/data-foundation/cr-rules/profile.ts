import {
  getCommanderCopyLimitDetail,
  isCommanderEligible,
  type CommanderCopyLimitDetail,
  type CommanderRuleCardInput,
} from "./cr-903-commander";
import {
  classifyLandTypeOverlay,
  detectActiveLandSubtypeThemes,
  type DeckLandSubtypeThemeDetection,
  type LandRuleCardLike,
  type LandTypeOverlayInfo,
} from "./cr-205-types";
import {
  analyzeCardFaces,
  type CardFaceAnalysis,
  type MultifaceCardInput,
} from "./cr-709-712-715-multiface";
import {
  extractCardMechanics,
  type ExtractedCardMechanic,
  type MechanicsExtractionCardInput,
} from "./cr-mechanics-registry";
import {
  classifyLandEntryProfile,
  classifyLandTempoRole,
  type LandAbilityCardInput,
  type LandEntryProfile,
  type LandTempoRole,
} from "./cr-602-614-abilities";
import {
  compileCardCostProfile,
  type CardCostProfile,
  type CastableCostInput,
} from "./cr-107-118-costs";

export type CrProfileCardInput = CommanderRuleCardInput &
  LandRuleCardLike &
  MultifaceCardInput &
  MechanicsExtractionCardInput &
  LandAbilityCardInput &
  CastableCostInput;

export type CardRulesProfile = {
  schemaVersion: "CardRulesProfile@1";
  oracleId?: string;
  name?: string;
  commander: {
    eligible: boolean;
    copyLimit: CommanderCopyLimitDetail;
  };
  faces: CardFaceAnalysis;
  landTypeOverlay: LandTypeOverlayInfo | null;
  landEntry: LandEntryProfile | null;
  landTempoRole: LandTempoRole | null;
  mechanics: ExtractedCardMechanic[];
  costs: CardCostProfile;
};

export type DeckRulesOverlay = {
  schemaVersion: "DeckRulesOverlay@1";
  landSubtypeThemes: DeckLandSubtypeThemeDetection;
  landTempoByOracleId: Record<string, LandTempoRole>;
};

/**
 * Compile a unified, player-safe, deterministic `CardRulesProfile@1` from all 6 static CR modules.
 */
export function buildCardRulesProfile(
  card: CrProfileCardInput,
  context?: {
    deckThemes?: DeckLandSubtypeThemeDetection;
    isFocusedSynergyFuel?: boolean;
    minInstantOrSorceryMv?: number;
    situationalMinColoredMana?: number;
  },
): CardRulesProfile {
  const faces = analyzeCardFaces(card);
  const isLandRelevant = faces.frontIsLand || faces.isMdfcBackLand;
  return {
    schemaVersion: "CardRulesProfile@1",
    ...(card.oracleId ? { oracleId: card.oracleId } : {}),
    ...(card.name ? { name: card.name } : {}),
    commander: {
      eligible: isCommanderEligible(card),
      copyLimit: getCommanderCopyLimitDetail(card),
    },
    faces,
    landTypeOverlay: classifyLandTypeOverlay(card),
    landEntry: isLandRelevant ? classifyLandEntryProfile(card) : null,
    landTempoRole: isLandRelevant
      ? classifyLandTempoRole(card, {
          deckThemes: context?.deckThemes,
          isFocusedSynergyFuel: context?.isFocusedSynergyFuel,
        })
      : null,
    mechanics: extractCardMechanics(card),
    costs: compileCardCostProfile(card, context),
  };
}

/**
 * Compile a deck-wide `DeckRulesOverlay@1` combining CR 205.3i land-subtype themes,
 * universal land-type overlays, and per-land tempo classifications.
 */
export function buildDeckRulesOverlay(
  deckCards: ReadonlyArray<CrProfileCardInput>,
  options?: {
    synergyGroups?: Parameters<typeof detectActiveLandSubtypeThemes>[1];
    focusedSynergyOracleIds?: ReadonlySet<string>;
  },
): DeckRulesOverlay {
  const landSubtypeThemes = detectActiveLandSubtypeThemes(deckCards, options?.synergyGroups);
  const landTempoByOracleId: Record<string, LandTempoRole> = {};
  for (const card of deckCards) {
    const faces = analyzeCardFaces(card);
    if (!faces.frontIsLand && !faces.isMdfcBackLand) continue;
    const key = card.oracleId ?? card.name;
    if (!key) continue;
    landTempoByOracleId[key] = classifyLandTempoRole(card, {
      deckThemes: landSubtypeThemes,
      isFocusedSynergyFuel: options?.focusedSynergyOracleIds?.has(key) ?? false,
    });
  }
  return {
    schemaVersion: "DeckRulesOverlay@1",
    landSubtypeThemes,
    landTempoByOracleId,
  };
}
