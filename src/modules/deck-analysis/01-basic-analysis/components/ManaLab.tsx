"use client";

import { useMemo, useState } from "react";
import { analyzeManaBase, type DeckEntry, type ManaCard, type ManaColor } from "@/lib/deck";
import type { ResolutionMap } from "@/modules/deck-management/deck-cards";
import { cardForEntry } from "@/modules/deck-management/card-resolution-cache";
import { ManaSymbol } from "@/modules/data-foundation/components/ManaSymbols";

const COLORS: ManaColor[] = ["W", "U", "B", "R", "G", "C"];
const COLOR_NAMES: Record<ManaColor, string> = {
  W: "White",
  U: "Blue",
  B: "Black",
  R: "Red",
  G: "Green",
  C: "Colorless",
};

function toManaCards(entries: DeckEntry[], map: ResolutionMap): ManaCard[] {
  return entries.flatMap((entry) => {
    const card = cardForEntry(map, entry);
    if (!card) return [];
    return [
      {
        name: card.name,
        quantity: entry.quantity,
        cmc: card.cmc,
        mana_cost: card.mana_cost,
        color_identity: card.color_identity,
        type_line: card.type_line.split("//")[0],
        oracle_text: card.oracle_text,
        produced_mana: card.produced_mana,
      },
    ];
  });
}

function percent(value: number): string {
  return `${Math.round(value * 100)}%`;
}

export default function ManaLab({
  commanders,
  mainboard,
  map,
  loading,
}: {
  commanders: DeckEntry[];
  mainboard: DeckEntry[];
  map: ResolutionMap;
  loading: boolean;
}) {
  const [selectedName, setSelectedName] = useState("");
  const analysis = useMemo(
    () => analyzeManaBase(toManaCards(commanders, map), toManaCards(mainboard, map)),
    [commanders, mainboard, map],
  );

  const demandedColors = COLORS.filter((color) => analysis.pipDemand[color] > 0);
  const weakestColor = demandedColors.reduce<ManaColor | null>((weakest, color) => {
    if (!weakest) return color;
    return (analysis.coverage[color].ratio ?? Infinity) <
      (analysis.coverage[weakest].ratio ?? Infinity)
      ? color
      : weakest;
  }, null);
  const riskyCards = [...analysis.cards]
    .filter((card) => card.targetTurn <= 10)
    .sort((a, b) => a.onCurveProbability - b.onCurveProbability)
    .slice(0, 12);
  const selected = analysis.cards.find((card) => card.name === selectedName) ?? riskyCards[0];
  const analyzedQuantity = analysis.cards.reduce((sum, card) => sum + card.quantity, 0);
  const onCurveAverage =
    analyzedQuantity > 0
      ? analysis.cards.reduce((sum, card) => sum + card.onCurveProbability * card.quantity, 0) /
        analyzedQuantity
      : 0;
  const turnThree = analysis.landDrops.find((point) => point.turn === 3)?.probability ?? 0;

  if (loading) {
    return (
      <section className="mana-lab loading-lab" aria-label="Mana Lab">
        Computing mana statistics…
      </section>
    );
  }

  return (
    <section className="mana-lab" aria-label="Mana Lab">
      <header className="mana-lab-intro">
        <div>
          <p className="eyebrow">TIER 0 // MANA</p>
          <h2>Mana Runway</h2>
        </div>
        <p>Explore land drops, colored sources and the probability of paying a card’s mana cost.</p>
      </header>

      <div className="mana-summary-grid">
        <article>
          <span>LANDS</span>
          <strong>{analysis.landCount}</strong>
          <small>{analysis.flexibleLandCount} multicolor sources</small>
        </article>
        <article>
          <span>TURN 3</span>
          <strong>{percent(turnThree)}</strong>
          <small>First three land drops</small>
        </article>
        <article>
          <span>ON CURVE</span>
          <strong>{percent(onCurveAverage)}</strong>
          <small>Average nonland on-curve cast</small>
        </article>
        <article
          className={
            weakestColor && (analysis.coverage[weakestColor].ratio ?? 1) < 0.9
              ? "summary-alert"
              : ""
          }
        >
          <span>WATCH</span>
          <strong>{weakestColor ? `${COLOR_NAMES[weakestColor]}` : "—"}</strong>
          <small>
            {weakestColor
              ? `${analysis.landSources[weakestColor]} land sources`
              : "No colored requirements"}
          </small>
        </article>
      </div>

      <div className="mana-dashboard-grid">
        <section className="mana-card supply-demand">
          <header>
            <div>
              <p className="eyebrow">COLOR BALANCE</p>
              <h3>Color balance</h3>
            </div>
            <span>Land sources / mana symbols</span>
          </header>
          <div className="balance-list">
            {demandedColors.map((color) => {
              const item = analysis.coverage[color];
              const ratio = item.ratio ?? 0;
              return (
                <div className="balance-row" key={color}>
                  <b data-color={color}>
                    <ManaSymbol symbol={`{${color}}`} />
                  </b>
                  <div>
                    <span
                      className="rail demand-rail"
                      style={{ width: `${Math.min(100, item.demandShare * 260)}%` }}
                    />
                    <span
                      className="rail production-rail"
                      style={{ width: `${Math.min(100, item.productionShare * 260)}%` }}
                    />
                  </div>
                  <strong className={ratio < 0.9 ? "risk" : ratio > 1.18 ? "surplus" : "balanced"}>
                    {analysis.landSources[color]}{" "}
                    <small>{ratio < 0.9 ? "Low" : ratio > 1.18 ? "High" : "Balanced"}</small>
                  </strong>
                </div>
              );
            })}
          </div>
          <div className="rail-legend">
            <span>Mana demand</span>
            <span>Land supply</span>
          </div>
        </section>

        <section className="mana-card land-runway">
          <header>
            <div>
              <p className="eyebrow">LAND DROPS</p>
              <h3>Land drops</h3>
            </div>
            <span>No mulligans</span>
          </header>
          <div className="runway-chart">
            {analysis.landDrops.map((point) => (
              <div key={point.turn}>
                <strong>{percent(point.probability)}</strong>
                <i>
                  <span style={{ height: `${point.probability * 100}%` }} />
                </i>
                <b>Turn {point.turn}</b>
              </div>
            ))}
          </div>
          <p className="method-note">
            Seven-card opener and one draw per turn. Mulligans and draw spells are not modeled.
          </p>
        </section>

        <section className="mana-card source-ledger">
          <header>
            <div>
              <p className="eyebrow">SOURCE LEDGER</p>
              <h3>Source ledger</h3>
            </div>
            <span>Pip density {percent(analysis.pipDensity)}</span>
          </header>
          <dl>
            <div>
              <dt>Lands</dt>
              <dd>{analysis.landCount}</dd>
            </div>
            <div>
              <dt>Flexible lands</dt>
              <dd>{analysis.flexibleLandCount}</dd>
            </div>
            <div>
              <dt>Slow lands</dt>
              <dd>{analysis.slowLandCount}</dd>
            </div>
            <div>
              <dt>Nonland sources</dt>
              <dd>{analysis.auxiliaryProducerCount}</dd>
            </div>
          </dl>
          <div className="source-pips">
            {COLORS.map((color) => (
              <span key={color} data-color={color} title={`${COLOR_NAMES[color]} land sources`}>
                <ManaSymbol symbol={`{${color}}`} />
                <b>{analysis.landSources[color]}</b>
              </span>
            ))}
          </div>
          <p className="method-note">
            Mana rocks are listed separately and do not count as lands for land-drop probabilities.
          </p>
        </section>

        <section className="mana-card casting-risk">
          <header>
            <div>
              <p className="eyebrow">CASTING WINDOW</p>
              <h3>On-curve casting</h3>
            </div>
            <span>Select a card for its timeline</span>
          </header>
          <div className="casting-layout">
            <ol className="risk-list">
              {riskyCards.map((card) => (
                <li key={card.name}>
                  <button
                    className={selected?.name === card.name ? "active" : ""}
                    onClick={() => setSelectedName(card.name)}
                  >
                    <span>
                      <b>{card.name}</b>
                      <small>Target T{card.targetTurn}</small>
                    </span>
                    <strong className={card.onCurveProbability < 0.7 ? "risk" : ""}>
                      {percent(card.onCurveProbability)}
                    </strong>
                  </button>
                </li>
              ))}
            </ol>
            {selected && (
              <div className="casting-timeline">
                <div>
                  <span>SELECTED CARD</span>
                  <strong>{selected.name}</strong>
                </div>
                <div className="timeline-bars">
                  {selected.timeline.slice(1).map((probability, index) => {
                    const turn = index + 1;
                    return (
                      <i key={turn} className={turn === selected.targetTurn ? "target" : ""}>
                        <span style={{ height: `${probability * 100}%` }} />
                        <b>T{turn}</b>
                      </i>
                    );
                  })}
                </div>
                <p>
                  Target-turn probability <strong>{percent(selected.onCurveProbability)}</strong>
                </p>
              </div>
            )}
          </div>
        </section>
      </div>

      <footer className="mana-method">
        <span aria-hidden="true" />
        <p>
          <strong>Method: </strong>Hypergeometric draws and color-source matching. Fetch sequencing,
          tapped-land timing, cost reductions, Treasures and opponent taxes are not modeled.
        </p>
      </footer>
    </section>
  );
}
