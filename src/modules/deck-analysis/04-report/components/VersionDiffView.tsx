"use client";

import type { DeckVersionDiffV2 } from "../contracts";

function fmtDelta(n: number): string {
  if (n > 0) return `+${n.toFixed(2)}`;
  if (n < 0) return n.toFixed(2);
  return "0.00";
}

export default function VersionDiffView({
  diff,
  onHoverCard,
  onSelectCard,
}: {
  diff: DeckVersionDiffV2;
  onHoverCard?: (oracleId: string | null) => void;
  onSelectCard?: (oracleId: string) => void;
}) {
  const { cards, assessments, mechanisms } = diff;
  return (
    <section className="wb-version-diff" aria-label="Comparison with previous analyzed version">
      <header className="wb-version-diff-header">
        <p className="wb-eyebrow">Version Comparison</p>
        <h3>Changes vs. Previous Analyzed Version</h3>
      </header>
      <div className="wb-version-diff-metrics">
        <div>
          <span>Power (heuristic)</span>
          <strong>
            {assessments.powerPointBefore.toFixed(2)} → {assessments.powerPointAfter.toFixed(2)} (
            {fmtDelta(assessments.powerPointDelta)})
          </strong>
        </div>
        <div>
          <span>Bracket (recommended / floor)</span>
          <strong>
            B{assessments.bracketRecommendedBefore} (F{assessments.bracketFloorBefore}) → B
            {assessments.bracketRecommendedAfter} (F{assessments.bracketFloorAfter})
          </strong>
        </div>
        <div>
          <span>Evidence confidence</span>
          <strong>
            {assessments.confidenceLevelBefore} → {assessments.confidenceLevelAfter} (
            {fmtDelta(assessments.confidenceScoreDelta)})
          </strong>
        </div>
      </div>
      <div className="wb-version-diff-dims">
        {Object.entries(assessments.dimensionDeltas).map(([key, delta]) => (
          <span key={key} className="wb-diff-pill">
            {key}: {fmtDelta(delta)}
          </span>
        ))}
      </div>
      {(cards.removed.length > 0 || cards.added.length > 0 || cards.quantityChanged.length > 0) && (
        <div className="wb-version-diff-cards">
          {cards.removed.length > 0 && (
            <div>
              <strong>Removed ({cards.removed.length})</strong>
              <div className="wb-diff-chip-list">
                {cards.removed.map((c) => (
                  <button
                    key={c.oracleId}
                    type="button"
                    className="wb-report-card-chip"
                    onMouseEnter={() => onHoverCard?.(c.oracleId)}
                    onClick={() => onSelectCard?.(c.oracleId)}
                  >
                    −{c.quantity} {c.name}
                  </button>
                ))}
              </div>
            </div>
          )}
          {cards.added.length > 0 && (
            <div>
              <strong>Added ({cards.added.length})</strong>
              <div className="wb-diff-chip-list">
                {cards.added.map((c) => (
                  <button
                    key={c.oracleId}
                    type="button"
                    className="wb-report-card-chip"
                    onMouseEnter={() => onHoverCard?.(c.oracleId)}
                    onClick={() => onSelectCard?.(c.oracleId)}
                  >
                    +{c.quantity} {c.name}
                  </button>
                ))}
              </div>
            </div>
          )}
          {cards.quantityChanged.length > 0 && (
            <div>
              <strong>Quantity changed ({cards.quantityChanged.length})</strong>
              <div className="wb-diff-chip-list">
                {cards.quantityChanged.map((c) => (
                  <span key={c.oracleId} className="wb-diff-pill">
                    {c.name}: {c.before} → {c.after}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
      {(mechanisms.resolvedDiagnosticTitles.length > 0 ||
        mechanisms.introducedDiagnosticTitles.length > 0 ||
        mechanisms.addedConfirmedComboRouteIds.length > 0 ||
        mechanisms.removedConfirmedComboRouteIds.length > 0) && (
        <div className="wb-version-diff-mechs">
          {mechanisms.resolvedDiagnosticTitles.length > 0 && (
            <p className="wb-caption">
              Resolved diagnostics: {mechanisms.resolvedDiagnosticTitles.join("; ")}
            </p>
          )}
          {mechanisms.introducedDiagnosticTitles.length > 0 && (
            <p className="wb-caption">
              New diagnostics: {mechanisms.introducedDiagnosticTitles.join("; ")}
            </p>
          )}
          {mechanisms.removedConfirmedComboRouteIds.length > 0 && (
            <p className="wb-caption">
              Removed confirmed combos: {mechanisms.removedConfirmedComboRouteIds.length}
            </p>
          )}
          {mechanisms.addedConfirmedComboRouteIds.length > 0 && (
            <p className="wb-caption">
              Added confirmed combos: {mechanisms.addedConfirmedComboRouteIds.length}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
