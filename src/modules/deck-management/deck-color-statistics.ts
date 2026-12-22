import type { ResolvedCard } from "@/modules/deck-management/deck-cards";
export const DECK_COLORS = ["W", "U", "B", "R", "G", "C"] as const;
export type DeckColor = (typeof DECK_COLORS)[number];
export function computeColorStatistics(cards: { card: ResolvedCard; quantity: number }[]) {
  const colors = Object.fromEntries(
    DECK_COLORS.map((color) => [
      color,
      {
        cardCount: 0,
        cardShare: 0,
        pips: 0,
        pipShare: 0,
        producingLands: 0,
        productionShare: 0,
        symbolLands: 0,
        symbolShare: 0,
        curve: Array.from({ length: 7 }, (_, manaValue) => ({ manaValue, count: 0 })),
      },
    ]),
  ) as Record<
    DeckColor,
    {
      cardCount: number;
      cardShare: number;
      pips: number;
      pipShare: number;
      producingLands: number;
      productionShare: number;
      symbolLands: number;
      symbolShare: number;
      curve: { manaValue: number; count: number }[];
    }
  >;
  let nonlandCount = 0,
    landCount = 0;
  for (const { card, quantity } of cards) {
    const land = /\bLand\b/.test(card.type_line.split("//")[0]);
    if (land) {
      landCount += quantity;
      const landText = `${card.mana_cost ?? ""} ${card.oracle_text ?? ""}`;
      const symbols = landText.match(/\{[^}]+\}/g) ?? [];
      for (const color of DECK_COLORS) {
        if (card.produced_mana.includes(color)) colors[color].producingLands += quantity;
        if (symbols.some((symbol) => symbol.slice(1, -1).split("/").includes(color)))
          colors[color].symbolLands += quantity;
      }
      continue;
    }
    nonlandCount += quantity;
    for (const color of card.colors.length ? card.colors : ["C"]) {
      if (!DECK_COLORS.includes(color as DeckColor)) continue;
      colors[color as DeckColor].cardCount += quantity;
      colors[color as DeckColor].curve[Math.min(6, Math.floor(card.cmc))].count += quantity;
    }
    for (const symbol of card.mana_cost?.match(/\{[^}]+\}/g) ?? []) {
      const parts = symbol
        .slice(1, -1)
        .split("/")
        .filter((part) => DECK_COLORS.includes(part as DeckColor));
      for (const part of parts) colors[part as DeckColor].pips += quantity / parts.length;
    }
  }
  const totalPips = Object.values(colors).reduce((sum, color) => sum + color.pips, 0);
  for (const color of Object.values(colors)) {
    color.cardShare = nonlandCount ? color.cardCount / nonlandCount : 0;
    color.pipShare = totalPips ? color.pips / totalPips : 0;
    color.productionShare = landCount ? color.producingLands / landCount : 0;
    color.symbolShare = landCount ? color.symbolLands / landCount : 0;
  }
  return { colors, nonlandCount, landCount, totalPips };
}
