"use client";
import { useMemo } from "react";
import type { Deck } from "@/lib/deck";
import type { ResolutionMap } from "@/modules/deck-management/deck-cards";
import { cardForEntry } from "@/modules/deck-management/card-resolution-cache";
import {
  bracketCardFloor,
  BRACKET_POLICY_URL,
  checkDeckConstruction,
} from "@/modules/deck-management/deck-construction";
import { Icon } from "@/modules/data-foundation/components/ManaSymbols";
export default function DeckStatus({
  deck,
  map,
  ready,
}: {
  deck: Deck;
  map: ResolutionMap;
  ready: boolean;
}) {
  const check = useMemo(() => checkDeckConstruction(deck, map), [deck, map]);
  const bracket = useMemo(
    () =>
      bracketCardFloor(
        [...deck.commanders, ...deck.mainboard].flatMap((entry) => {
          const card = cardForEntry(map, entry);
          return card ? [{ card, quantity: entry.quantity }] : [];
        }),
      ),
    [deck.commanders, deck.mainboard, map],
  );
  const status = ready ? check.status : "pending";
  const label = {
    legal: "Legal",
    invalid: "Invalid",
    pending: "Checking",
    review: "Review required",
  }[status];
  return (
    <details className={`wb-deck-status status-${status}`}>
      <summary
        aria-label={`Commander legality: ${label}. ${ready ? `Bracket floor ${bracket.minimum}` : "Bracket pending"}`}
      >
        <Icon name={status === "legal" ? "check" : status === "invalid" ? "cross" : "info"} />
        <span>Commander</span>
        <span className="wb-status-label">{label}</span>
        <span className="wb-bracket-floor">
          {ready ? `Bracket ≥ ${bracket.minimum}` : "Bracket —"}
        </span>
      </summary>
      <section className="wb-status-popover" aria-label="Commander construction and bracket">
        <h2>Commander construction</h2>
        <strong>{label}</strong>
        <ul>
          {check.errors.map((message) => (
            <li key={message}>{message}</li>
          ))}
          {check.warnings.map((message) => (
            <li key={message}>{message}</li>
          ))}
        </ul>
        {status === "legal" && (
          <p>
            100 cards, commander eligibility and pairing, singleton/copy limits, color identity and
            loaded card legality checks passed.
          </p>
        )}
        <p className="wb-caption">
          Sideboard and Considering are outside the playable deck. Companion restrictions require
          review. Card legality uses Scryfall data{" "}
          {check.dates[0] ? `checked ${check.dates[0].slice(0, 10)}` : "when available"}.{" "}
          {check.version}
        </p>
        <h2>Official bracket floor {ready ? `≥ ${bracket.minimum}` : "—"}</h2>
        {ready ? (
          <>
            <ul>
              {bracket.reasons.length ? (
                bracket.reasons.map((reason) => <li key={reason}>{reason}</li>)
              ) : (
                <li>No identified card restriction raises the floor above 1.</li>
              )}
            </ul>
            <p>
              This is a lower bound from identified card restrictions, not a full bracket
              assignment. Combos, turn expectations and play intent belong to deck analysis.
            </p>
          </>
        ) : (
          <p>Resolve all active cards to compute the floor.</p>
        )}
        <a href={BRACKET_POLICY_URL} target="_blank" rel="noreferrer">
          Wizards bracket policy · {bracket.policyVersion}
        </a>
      </section>
    </details>
  );
}
