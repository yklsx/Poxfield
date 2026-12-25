import { frontTypeLineOf, stripReminderAndCollapse } from "./cr-text-utils";

export type MultifaceFaceInput = {
  name?: string | null;
  manaCost?: string | null;
  mana_cost?: string | null;
  typeLine?: string | null;
  type_line?: string | null;
  oracleText?: string | null;
  oracle_text?: string | null;
  cardTypes?: readonly string[];
  supertypes?: readonly string[];
  subtypes?: readonly string[];
};

export type MultifaceCardInput = {
  name?: string | null;
  layout?: string | null;
  manaValue?: number;
  cmc?: number;
  manaCost?: string | null;
  mana_cost?: string | null;
  typeLine?: string | null;
  type_line?: string | null;
  oracleText?: string | null;
  oracle_text?: string | null;
  faceData?: ReadonlyArray<MultifaceFaceInput>;
  faces?: ReadonlyArray<MultifaceFaceInput>;
};

export type AnalyzedCardFace = {
  faceIndex: number;
  name: string;
  manaCost: string | null;
  manaValue: number;
  typeLine: string;
  oracleText: string;
  isLand: boolean;
  isAftermathOnly: boolean;
  fromHandCastable: boolean;
};

export type CardFaceAnalysis = {
  layout: string;
  faces: AnalyzedCardFace[];
  frontFace: AnalyzedCardFace;
  backFace: AnalyzedCardFace | null;
  isMultiFaced: boolean;
  /** CR 709: Split / Fuse / Aftermath / Room */
  isSplitLike: boolean;
  /** CR 712: Modal Double-Faced Card */
  isModalDfc: boolean;
  /** CR 712: Transforming Double-Faced Card */
  isTransformDfc: boolean;
  /** CR 715: Adventurer card */
  isAdventure: boolean;
  /** CR 709.3a / 702.102: Split card with Fuse */
  hasFuse: boolean;
  frontIsLand: boolean;
  backIsLand: boolean;
  /** MDFC with nonland front face and land back face (e.g. Sink into Stupor // Soporific Springs). */
  isMdfcBackLand: boolean;
  /** Any multi-face card where at least one face is a land and another face is a nonland spell/permanent. */
  isModalSpellLand: boolean;
  /** The primary land face (back face for MDFC spell-lands, otherwise front face if land, else null). */
  landFace: AnalyzedCardFace | null;
  /** Non-land faces with a mana cost that can be cast (includes graveyard-only Aftermath faces with `fromHandCastable: false`). */
  castableFaces: AnalyzedCardFace[];
  /** Cheapest nonland face castable from hand (CR 709.3a / 712 / 715), excluding Aftermath back halves. */
  cheapestFromHandCastFace: AnalyzedCardFace | null;
};

/** Compute printed mana value of a mana cost string (CR 202.3; `{X}`/`{Y}`/`{Z}` contribute 0). */
export function computePrintedManaCostMv(cost: string | null | undefined): number {
  if (!cost) return 0;
  const symbols = cost.match(/\{([^}]+)\}/g) ?? [];
  let mv = 0;
  for (const wrapped of symbols) {
    const inner = wrapped.slice(1, -1).toUpperCase();
    if (inner === "X" || inner === "Y" || inner === "Z" || inner === "T" || inner === "Q") continue;
    if (/^\d+$/.test(inner)) {
      mv += Number(inner);
    } else if (/^2\/[WUBRG]$/.test(inner)) {
      mv += 2;
    } else {
      mv += 1;
    }
  }
  return mv;
}

function isFaceTypeLand(face: MultifaceFaceInput, fallbackTypeLine: string): boolean {
  if (face.cardTypes && face.cardTypes.length > 0) {
    return face.cardTypes.includes("Land");
  }
  const typeLine = face.typeLine ?? face.type_line ?? fallbackTypeLine;
  return /\bLand\b/i.test((typeLine.split("—")[0] ?? typeLine).trim());
}

/**
 * Unified CR 709 (Split/Fuse/Aftermath/Room), CR 712 (MDFC/Transform DFC), and CR 715 (Adventure)
 * card-face analyzer. Works identically on SnapshotCard, CardFactProfile, ResolvedCard, and raw SQLite rows.
 */
export function analyzeCardFaces(card: MultifaceCardInput): CardFaceAnalysis {
  const layout = (card.layout ?? "normal").toLowerCase();
  const rawFaces = card.faceData && card.faceData.length > 0
    ? card.faceData
    : card.faces && card.faces.length > 0
      ? card.faces
      : null;

  const fullTypeLine = card.typeLine ?? card.type_line ?? "";
  const fullOracleText = card.oracleText ?? card.oracle_text ?? "";
  const fullManaCost = card.manaCost ?? card.mana_cost ?? null;
  const fullName = card.name ?? "";

  let faces: AnalyzedCardFace[];
  if (rawFaces && rawFaces.length > 0) {
    faces = rawFaces.map((f, idx) => {
      const typeLine = f.typeLine ?? f.type_line ?? (idx === 0 ? frontTypeLineOf(fullTypeLine) : "");
      const oracleText = f.oracleText ?? f.oracle_text ?? (idx === 0 ? fullOracleText : "");
      const manaCost =
        f.manaCost !== undefined
          ? f.manaCost
          : f.mana_cost !== undefined
            ? f.mana_cost
            : idx === 0
              ? fullManaCost
              : null;
      const isLand = isFaceTypeLand(f, typeLine);
      const isAftermathOnly = idx > 0 && /^\s*Aftermath\b/i.test(oracleText);
      const isTransformBack = idx > 0 && layout === "transform";
      const fromHandCastable = !isLand && Boolean(manaCost) && !isAftermathOnly && !isTransformBack;
      const manaValue = manaCost
        ? computePrintedManaCostMv(manaCost)
        : idx === 0 && !isLand
          ? Math.max(0, card.manaValue ?? card.cmc ?? 0)
          : 0;
      return {
        faceIndex: idx,
        name: (f.name ?? fullName.split(" // ")[idx] ?? fullName).trim(),
        manaCost: manaCost ?? null,
        manaValue,
        typeLine,
        oracleText,
        isLand,
        isAftermathOnly,
        fromHandCastable,
      };
    });
  } else if (fullTypeLine.includes("//")) {
    // Fallback splitting for raw SQLite rows without hydrated faceData array
    const typeParts = fullTypeLine.split(/\s*\/\/\s*/);
    const nameParts = fullName.split(/\s*\/\/\s*/);
    const costParts = fullManaCost ? fullManaCost.split(/\s*\/\/\s*/) : [];
    const oracleParts = fullOracleText.includes("\n//\n")
      ? fullOracleText.split(/\n\/\/\n/)
      : fullOracleText.split(/\s*\/\/\s*/);
    faces = typeParts.map((tp, idx) => {
      const typeLine = tp.trim();
      const oracleText = (oracleParts[idx] ?? (idx === 0 ? fullOracleText : "")).trim();
      const manaCost = (costParts[idx] ?? (idx === 0 ? fullManaCost : null))?.trim() || null;
      const isLand = /\bLand\b/i.test(typeLine.split("—")[0] ?? typeLine);
      const isAftermathOnly = idx > 0 && /^\s*Aftermath\b/i.test(oracleText);
      const isTransformBack = idx > 0 && layout === "transform";
      const fromHandCastable = !isLand && Boolean(manaCost) && !isAftermathOnly && !isTransformBack;
      const manaValue = manaCost
        ? computePrintedManaCostMv(manaCost)
        : idx === 0 && !isLand
          ? Math.max(0, card.manaValue ?? card.cmc ?? 0)
          : 0;
      return {
        faceIndex: idx,
        name: (nameParts[idx] ?? fullName).trim(),
        manaCost,
        manaValue,
        typeLine,
        oracleText,
        isLand,
        isAftermathOnly,
        fromHandCastable,
      };
    });
  } else {
    const isLand = /\bLand\b/i.test((fullTypeLine.split("—")[0] ?? fullTypeLine).trim());
    const manaValue = fullManaCost
      ? computePrintedManaCostMv(fullManaCost)
      : Math.max(0, card.manaValue ?? card.cmc ?? 0);
    faces = [
      {
        faceIndex: 0,
        name: fullName.trim(),
        manaCost: fullManaCost,
        manaValue,
        typeLine: fullTypeLine,
        oracleText: fullOracleText,
        isLand,
        isAftermathOnly: false,
        fromHandCastable: !isLand,
      },
    ];
  }

  const frontFace = faces[0];
  const backFace = faces.length > 1 ? faces[1] : null;
  const isMultiFaced = faces.length > 1 || fullTypeLine.includes("//");
  const isSplitLike = layout === "split";
  const isModalDfc = layout === "modal_dfc";
  const isTransformDfc = layout === "transform";
  const isAdventure = layout === "adventure";
  const hasFuse =
    isSplitLike &&
    faces.some((f) => /\bfuse\b/i.test(stripReminderAndCollapse(f.oracleText)));

  const frontIsLand = frontFace.isLand;
  const backIsLand = faces.slice(1).some((f) => f.isLand);
  const isMdfcBackLand =
    !frontIsLand &&
    backIsLand &&
    (isModalDfc || (layout === "normal" && fullTypeLine.includes("//")));

  const isModalSpellLand =
    isMultiFaced &&
    ((frontIsLand && faces.slice(1).some((f) => !f.isLand)) || isMdfcBackLand);

  const landFace = frontIsLand
    ? frontFace
    : isMdfcBackLand
      ? (faces.slice(1).find((f) => f.isLand) ?? null)
      : null;

  const castableFaces = faces.filter((f) => !f.isLand && Boolean(f.manaCost));
  const fromHandFaces = castableFaces.filter((f) => f.fromHandCastable);
  const cheapestFromHandCastFace =
    fromHandFaces.length > 0
      ? fromHandFaces.reduce((best, cur) =>
          cur.manaValue < best.manaValue ? cur : best,
        )
      : null;

  return {
    layout,
    faces,
    frontFace,
    backFace,
    isMultiFaced,
    isSplitLike,
    isModalDfc,
    isTransformDfc,
    isAdventure,
    hasFuse,
    frontIsLand,
    backIsLand,
    isMdfcBackLand,
    isModalSpellLand,
    landFace,
    castableFaces,
    cheapestFromHandCastFace,
  };
}
