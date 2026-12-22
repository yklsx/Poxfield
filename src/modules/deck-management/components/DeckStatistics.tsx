"use client";
import { useMemo, useState } from "react";
import { computeDeckStats, type DeckEntry, type ResolvedCard as StatsCard } from "@/lib/deck";
import type { ResolutionMap } from "@/modules/deck-management/deck-cards";
import { cardForEntry } from "@/modules/deck-management/card-resolution-cache";
import {
  computeColorStatistics,
  DECK_COLORS,
  type DeckColor,
} from "@/modules/deck-management/deck-color-statistics";
import { ManaSymbol } from "@/modules/data-foundation/components/ManaSymbols";
import ManaLab from "@/modules/deck-analysis/01-basic-analysis/components/ManaLab";

export function statsCards(entries: DeckEntry[], map: ResolutionMap): StatsCard[] {
  return entries.flatMap((entry) => {
    const card = cardForEntry(map, entry);
    return card ? [{ ...card, quantity: entry.quantity }] : [];
  });
}
const percent = (value: number) => `${(value * 100).toFixed(1)}%`;
const names: Record<DeckColor, string> = {
  W: "White",
  U: "Blue",
  B: "Black",
  R: "Red",
  G: "Green",
  C: "Colorless",
};

export default function DeckStatistics({
  commanders,
  mainboard,
  map,
  ready,
  onPreview,
}: {
  commanders: DeckEntry[];
  mainboard: DeckEntry[];
  map: ResolutionMap;
  ready: boolean;
  onPreview: (name: string) => void;
}) {
  const [bin, setBin] = useState<number | null>(null),
    [color, setColor] = useState<DeckColor | "all">("all"),
    [manaOpen, setManaOpen] = useState(false);
  const entries = useMemo(
    () =>
      [...commanders, ...mainboard].flatMap((entry) => {
        const card = cardForEntry(map, entry);
        return card ? [{ card, quantity: entry.quantity }] : [];
      }),
    [commanders, mainboard, map],
  );
  const colors = useMemo(() => computeColorStatistics(entries), [entries]);
  const stats = useMemo(
    () => computeDeckStats(statsCards(commanders, map), statsCards(mainboard, map)),
    [commanders, mainboard, map],
  );
  const nonlands = entries.filter(({ card }) => !/\bLand\b/.test(card.type_line.split("//")[0]));
  const colored = nonlands.filter(
    ({ card }) =>
      color === "all" || (color === "C" ? card.colors.length === 0 : card.colors.includes(color)),
  );
  const curve = Array.from({ length: 7 }, (_, manaValue) => ({
    manaValue,
    count: colored
      .filter(({ card }) => Math.min(6, Math.floor(card.cmc)) === manaValue)
      .reduce((sum, { quantity }) => sum + quantity, 0),
  }));
  const selected =
      bin === null ? [] : colored.filter(({ card }) => Math.min(6, Math.floor(card.cmc)) === bin),
    max = Math.max(1, ...curve.map(({ count }) => count));
  return (
    <section className="wb-statistics" id="deck-statistics" aria-label="Deck statistics">
      <div className="wb-section-title">
        <h2>Deck Statistics</h2>
        <span className="wb-caption">{stats.totalCards} cards including commanders</span>
      </div>
      {!ready ? (
        <p className="wb-notice">
          Complete statistics require every active card to resolve successfully.
        </p>
      ) : (
        <>
          <div className="wb-stat-grid">
            <div>
              <div className="wb-section-title">
                <h3>Mana Curve</h3>
                <label className="wb-curve-filter">
                  Color
                  <select
                    aria-label="Curve color"
                    value={color}
                    onChange={(event) => setColor(event.target.value as DeckColor | "all")}
                  >
                    <option value="all">All colors</option>
                    {DECK_COLORS.map((value) => (
                      <option key={value} value={value}>
                        {names[value]}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="wb-curve" aria-label="Nonland mana curve">
                {curve.map((bucket) => (
                  <button
                    type="button"
                    className={`wb-curve-bin ${bin === bucket.manaValue ? "selected" : ""}`}
                    key={bucket.manaValue}
                    aria-pressed={bin === bucket.manaValue}
                    aria-label={`Mana Value ${bucket.manaValue === 6 ? "6+" : bucket.manaValue}, ${bucket.count} cards`}
                    onClick={() => setBin(bin === bucket.manaValue ? null : bucket.manaValue)}
                  >
                    <span>{bucket.count}</span>
                    <i style={{ height: `${(bucket.count / max) * 120}px` }} />
                    <b>{bucket.manaValue === 6 ? "6+" : bucket.manaValue}</b>
                  </button>
                ))}
              </div>
              <p className="wb-caption">
                Nonlands, including commanders. Front faces determine card type; 6+ is combined.
                Select a bar to inspect its cards.
              </p>
            </div>
            <div className="wb-curve-cards">
              <h3>{bin === null ? "Selected cards" : `Mana Value ${bin === 6 ? "6+" : bin}`}</h3>
              {bin === null ? (
                <p className="wb-caption">Select a curve bar to list its cards.</p>
              ) : (
                <div className="wb-curve-card-grid">
                  {selected.map(({ card, quantity }, index) => (
                    <button
                      type="button"
                      className="wb-link"
                      key={`${card.oracle_id}/${index}`}
                      onMouseEnter={() => onPreview(card.printing?.id ?? card.name)}
                      onFocus={() => onPreview(card.printing?.id ?? card.name)}
                      onClick={() => onPreview(card.printing?.id ?? card.name)}
                    >
                      {quantity} {card.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
          <details className="wb-stat-details">
            <summary>
              Color Distribution <span>Card colors and mana symbols</span>
            </summary>
            <div className="wb-stat-grid wb-color-distributions">
              <section>
                <h3>Card colors</h3>
                {DECK_COLORS.map((value) => (
                  <div className="wb-color-bar" key={value}>
                    <ManaSymbol symbol={`{${value}}`} />
                    <span className="wb-color-track">
                      <i
                        data-color={value}
                        style={{ width: percent(colors.colors[value].cardShare) }}
                      />
                    </span>
                    <b>{colors.colors[value].cardCount}</b>
                    <span>{percent(colors.colors[value].cardShare)}</span>
                  </div>
                ))}
                <p className="wb-caption">
                  Share of {colors.nonlandCount} nonland cards. Multicolored cards count in each
                  color; percentages can sum above 100%. Uses card colors, not color identity.
                </p>
              </section>
              <section>
                <h3>Mana symbols</h3>
                {DECK_COLORS.map((value) => (
                  <div className="wb-color-bar" key={value}>
                    <ManaSymbol symbol={`{${value}}`} />
                    <span className="wb-color-track">
                      <i
                        data-color={value}
                        style={{ width: percent(colors.colors[value].pipShare) }}
                      />
                    </span>
                    <b>{Number(colors.colors[value].pips.toFixed(2))}</b>
                    <span>{percent(colors.colors[value].pipShare)}</span>
                  </div>
                ))}
                <p className="wb-caption">
                  Nonland costs only. Hybrid symbols divide equally between their colors; generic,
                  snow and variable symbols are excluded. Colorless means an explicit {"{C}"}{" "}
                  requirement.
                </p>
              </section>
            </div>
          </details>
          <details className="wb-stat-details">
            <summary>
              Land Color Analysis <span>Production and printed symbols</span>
            </summary>
            <div className="wb-table-scroll">
              <table className="wb-color-table">
                <thead>
                  <tr>
                    <th>Color</th>
                    <th>Can produce</th>
                    <th>Share of lands</th>
                    <th>Has mana symbol</th>
                    <th>Share of lands</th>
                  </tr>
                </thead>
                <tbody>
                  {DECK_COLORS.map((value) => (
                    <tr key={value}>
                      <th>
                        <ManaSymbol symbol={`{${value}}`} /> {names[value]}
                      </th>
                      <td>{colors.colors[value].producingLands}</td>
                      <td>{percent(colors.colors[value].productionShare)}</td>
                      <td>{colors.colors[value].symbolLands}</td>
                      <td>{percent(colors.colors[value].symbolShare)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="wb-caption">
              Denominator: {colors.landCount} front-face lands. Production uses the mana colors
              listed by Scryfall; fetch targets are not expanded. Symbol counts use mana costs and
              Oracle text. Multicolor lands can appear in several rows.
            </p>
          </details>
          <details
            className="wb-stat-details"
            onToggle={(event) => setManaOpen(event.currentTarget.open)}
          >
            <summary>
              Mana Base Details <span>Sources, land drops and casting probabilities</span>
            </summary>
            {manaOpen && (
              <ManaLab commanders={commanders} mainboard={mainboard} map={map} loading={false} />
            )}
          </details>
          <p className="wb-caption">
            Average nonland mana value {stats.avgCmc ?? "—"} · {colors.landCount} front-face lands.
          </p>
        </>
      )}
    </section>
  );
}
