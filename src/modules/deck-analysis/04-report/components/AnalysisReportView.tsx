"use client";

import { useEffect, useRef, useState } from "react";
import type { PlayerAnalysisReportV2, ResolvedCardRef } from "../contracts";
import { formatMechanismEventLabel } from "../compose/report-labels";

export type AnalysisReportViewProps = {
  report: PlayerAnalysisReportV2;
  onHoverCard?: (oracleId: string | null) => void;
  onSelectCard?: (oracleId: string) => void;
  onHighlightGroup?: (oracleIds: readonly string[], label: string | null) => void;
  onTogglePinHighlight?: (oracleIds: readonly string[], label: string) => void;
  pinnedHighlightLabel?: string | null;
};

type ReportSectionTab = "overview" | "mana" | "roles" | "plan" | "matchups" | "cards";

const TABS: Array<{ id: ReportSectionTab; label: string }> = [
  { id: "overview", label: "Overview" },
  { id: "mana", label: "Mana & Hand" },
  { id: "roles", label: "Roles" },
  { id: "plan", label: "Plan & Combos" },
  { id: "matchups", label: "Matchups" },
  { id: "cards", label: "All Cards" },
];

const WHEEL_REDIRECT_DWELL_MS = 450;

function pct(value: number | null): string {
  return value === null ? "unquantified" : `${(value * 100).toFixed(1)}%`;
}

function CardChip({
  card,
  suffix,
  onHoverCard,
  onSelectCard,
}: {
  card: ResolvedCardRef;
  suffix?: string;
  onHoverCard?: (oracleId: string | null) => void;
  onSelectCard?: (oracleId: string) => void;
}) {
  return (
    <button
      type="button"
      className="wb-report-card-chip"
      data-report-card={card.oracleId}
      onMouseEnter={() => onHoverCard?.(card.oracleId)}
      onFocus={() => onHoverCard?.(card.oracleId)}
      onClick={() => onSelectCard?.(card.oracleId)}
    >
      {card.name}
      {suffix ? <span className="wb-report-chip-suffix">{suffix}</span> : null}
    </button>
  );
}

function GroupTrigger({
  groupId,
  label,
  oracleIds,
  count,
  pinnedHighlightLabel,
  onHighlightGroup,
  onTogglePinHighlight,
}: {
  groupId: string;
  label: string;
  oracleIds: readonly string[];
  count?: number;
  pinnedHighlightLabel?: string | null;
  onHighlightGroup?: (oracleIds: readonly string[], label: string | null) => void;
  onTogglePinHighlight?: (oracleIds: readonly string[], label: string) => void;
}) {
  const isPinned = pinnedHighlightLabel === label;
  const buttonRef = useRef<HTMLButtonElement>(null);
  const dwellTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wheelLinkedRef = useRef(false);
  const [wheelLinked, setWheelLinked] = useState(false);

  useEffect(() => {
    const el = buttonRef.current;
    if (!el) return;
    const handleWheel = (event: WheelEvent) => {
      if (!wheelLinkedRef.current) return;
      event.preventDefault();
      event.stopPropagation();
      window.scrollBy({ top: event.deltaY, left: 0, behavior: "auto" });
    };
    el.addEventListener("wheel", handleWheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", handleWheel);
      if (dwellTimerRef.current) clearTimeout(dwellTimerRef.current);
    };
  }, []);

  function startHover() {
    onHighlightGroup?.(oracleIds, label);
    if (dwellTimerRef.current) clearTimeout(dwellTimerRef.current);
    dwellTimerRef.current = setTimeout(() => {
      wheelLinkedRef.current = true;
      setWheelLinked(true);
    }, WHEEL_REDIRECT_DWELL_MS);
  }

  function endHover() {
    if (dwellTimerRef.current) {
      clearTimeout(dwellTimerRef.current);
      dwellTimerRef.current = null;
    }
    wheelLinkedRef.current = false;
    setWheelLinked(false);
    onHighlightGroup?.([], null);
  }

  return (
    <button
      ref={buttonRef}
      type="button"
      className={`wb-report-group-trigger ${isPinned ? "is-pinned-highlight" : ""} ${wheelLinked ? "is-wheel-linked" : ""}`}
      data-highlight-group={groupId}
      aria-pressed={isPinned}
      title={
        wheelLinked
          ? "Mouse wheel now scrolls the decklist; click to pin highlight"
          : "Hover to highlight cards in the decklist; pause briefly to scroll the decklist with your wheel; click to pin"
      }
      onMouseEnter={startHover}
      onMouseLeave={endHover}
      onFocus={() => onHighlightGroup?.(oracleIds, label)}
      onBlur={endHover}
      onClick={() => onTogglePinHighlight?.(oracleIds, label)}
    >
      <span>{label}</span>
      <span className="wb-report-group-badges">
        {wheelLinked && <span className="wb-report-scroll-cue">↕ Decklist</span>}
        <span className="wb-report-group-count">{count ?? oracleIds.length}</span>
      </span>
    </button>
  );
}

export default function AnalysisReportView({
  report,
  onHoverCard,
  onSelectCard,
  onHighlightGroup,
  onTogglePinHighlight,
  pinnedHighlightLabel,
}: AnalysisReportViewProps) {
  const [section, setSection] = useState<ReportSectionTab>("overview");
  const [cardFilter, setCardFilter] = useState("");

  const { power, bracket, confidence } = report.assessments;
  const mana = report.manaBaseAnalysis;
  const oh = report.openingHandProfile;
  const vel = report.velocityProfile;
  const roles = report.functionalRoles;

  const filteredDirectory = cardFilter.trim()
    ? report.cardDirectory.filter((row) => {
        const q = cardFilter.trim().toLowerCase();
        return (
          row.card.name.toLowerCase().includes(q) ||
          row.typeLine.toLowerCase().includes(q) ||
          row.roles.some((r) => r.toLowerCase().includes(q)) ||
          row.categoryTags.some((t) => t.toLowerCase().includes(q))
        );
      })
    : report.cardDirectory;

  const chipProps = { onHoverCard, onSelectCard };
  const groupProps = { pinnedHighlightLabel, onHighlightGroup, onTogglePinHighlight };

  const formatTutorTargets = (targetCount: number | null) => {
    if (targetCount === null) return "dynamic";
    if (targetCount >= oh.librarySize) return "any card";
    return `${targetCount} targets`;
  };

  return (
    <div className="wb-report-view" data-report-version={report.reportVersion}>
      <header className="wb-report-header">
        <p className="wb-eyebrow">{report.archetypeProfile.primaryArchetype}</p>
        <div className="wb-report-kpi-grid">
          <div className="wb-report-kpi">
            <span>Power (Heuristic)</span>
            <strong>{power.pointEstimate.toFixed(2)}</strong>
            <small>
              {power.interval.low.toFixed(2)}–{power.interval.high.toFixed(2)}
            </small>
          </div>
          <div className="wb-report-kpi">
            <span>Bracket</span>
            <strong>B{bracket.recommendedBracket}</strong>
            <small>
              Floor B{bracket.floorBracket} · {bracket.gameChangerCount} GC
            </small>
          </div>
          <div className="wb-report-kpi">
            <span>Confidence</span>
            <strong>{confidence.level.toUpperCase()}</strong>
            <small>{pct(confidence.score)} uncalibrated</small>
          </div>
        </div>
        <p className="wb-caption wb-report-hint">
          Hover a card name to preview it on the left. Hover a category to highlight cards in the
          decklist; pause briefly on a category to scroll the decklist with your wheel.
        </p>
      </header>

      <nav className="wb-report-subtabs" aria-label="Analysis report sections">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            aria-pressed={section === t.id}
            onClick={() => setSection(t.id)}
          >
            {t.label}
          </button>
        ))}
      </nav>

      {section === "overview" && (
        <div className="wb-report-section">
          <section className="wb-report-block">
            <h3>Rule 0 Pre-Game Brief</h3>
            <p className="wb-report-lead">{report.rule0Brief.winWindowSummary}</p>
            <p className="wb-caption">{report.rule0Brief.bracketSummary}</p>
            {power.rangeDrivers && (
              <div className="wb-report-range-drivers">
                <p className="wb-caption">
                  <strong>
                    Upside ({power.pointEstimate.toFixed(2)}–{power.interval.high.toFixed(2)}):
                  </strong>{" "}
                  {power.rangeDrivers.upside.map((d) => d.summary).join(" ")}
                </p>
                <p className="wb-caption">
                  <strong>
                    Downside ({power.interval.low.toFixed(2)}–{power.pointEstimate.toFixed(2)}):
                  </strong>{" "}
                  {power.rangeDrivers.downside.map((d) => d.summary).join(" ")}
                </p>
              </div>
            )}
            {report.archetypeProfile.themeTags.length > 0 && (
              <div className="wb-report-tag-row">
                {report.archetypeProfile.themeTags.map((tag) => (
                  <span key={tag} className="wb-report-tag">
                    {tag}
                  </span>
                ))}
              </div>
            )}
          </section>

          <section className="wb-report-block">
            <h3>Six-Dimension Profile</h3>
            <ul className="wb-report-dim-list">
              {power.dimensionExplanations.map((dim) => (
                <li key={dim.dimension}>
                  <div className="wb-report-dim-head">
                    <span>{dim.label}</span>
                    <strong>{dim.score.toFixed(2)}</strong>
                  </div>
                  <div className="wb-report-bar">
                    <i style={{ width: `${Math.min(100, dim.score * 10)}%` }} />
                  </div>
                  <div className="wb-report-dim-drivers">
                    {dim.drivers.map((driver, idx) => (
                      <p key={idx} className="wb-caption">
                        {driver}
                      </p>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          </section>

          <section className="wb-report-block">
            <h3>Official Bracket Evidence</h3>
            {bracket.gameChangerCards.length > 0 && (
              <div className="wb-report-group-block">
                <GroupTrigger
                  groupId="bracket:game-changers"
                  label="Official Game Changers"
                  oracleIds={bracket.gameChangerCards.map((c) => c.oracleId)}
                  {...groupProps}
                />
                <div className="wb-report-chip-list">
                  {bracket.gameChangerCards.map((c) => (
                    <CardChip key={c.oracleId} card={c} {...chipProps} />
                  ))}
                </div>
              </div>
            )}
            {bracket.hits.length === 0 ? (
              <p className="wb-caption">
                No Game Changers, active 2-card combos, extra turns, or mass land denial detected.
              </p>
            ) : (
              bracket.hits
                .filter(
                  (hit) =>
                    hit.rule !== "game-changers-1-to-3" && hit.rule !== "game-changers-4-plus",
                )
                .map((hit, idx) => (
                  <div key={`${hit.rule}:${idx}`} className="wb-report-group-block">
                    {hit.cards.length > 0 ? (
                      <GroupTrigger
                        groupId={`bracket-hit:${hit.rule}:${idx}`}
                        label={`${hit.rule} (Floor >= B${hit.minimumBracket})`}
                        oracleIds={hit.cards.map((c) => c.oracleId)}
                        {...groupProps}
                      />
                    ) : (
                      <strong>
                        {hit.rule} (Floor &gt;= B{hit.minimumBracket})
                      </strong>
                    )}
                    <p className="wb-caption">{hit.description}</p>
                    {hit.cards.length > 0 && hit.rule !== "cedh-metagame-profile" && (
                      <div className="wb-report-chip-list">
                        {hit.cards.map((c) => (
                          <CardChip key={c.oracleId} card={c} {...chipProps} />
                        ))}
                      </div>
                    )}
                  </div>
                ))
            )}
          </section>

          <section className="wb-report-block">
            <h3>
              Play Experience / Table Friction ({report.playExperienceProfile.overallFrictionTier})
            </h3>
            <p className="wb-caption">{report.playExperienceProfile.disclaimer}</p>
            {report.playExperienceProfile.categories.length === 0 ? (
              <p className="wb-caption">No high-friction table categories detected.</p>
            ) : (
              report.playExperienceProfile.categories.map((cat) => (
                <div key={cat.category} className="wb-report-group-block">
                  <GroupTrigger
                    groupId={`play-exp:${cat.category}`}
                    label={cat.label}
                    oracleIds={cat.cards.map((c) => c.oracleId)}
                    count={cat.count}
                    {...groupProps}
                  />
                  <div className="wb-report-chip-list">
                    {cat.cards.map((c) => (
                      <CardChip key={c.oracleId} card={c} {...chipProps} />
                    ))}
                  </div>
                </div>
              ))
            )}
          </section>
        </div>
      )}

      {section === "mana" && (
        <div className="wb-report-section">
          <section className="wb-report-block">
            <h3>
              Opening Hand &amp; Mulligan Odds ({oh.totalLandSources}/{oh.librarySize})
            </h3>
            <div className="wb-report-stat-strip">
              <span>
                0–1 Lands: <strong>{pct(oh.landBuckets.zeroToOne)}</strong>
              </span>
              <span>
                2–4 Lands: <strong>{pct(oh.landBuckets.twoToFour)}</strong>
              </span>
              <span>
                5+ Lands: <strong>{pct(oh.landBuckets.fivePlus)}</strong>
              </span>
            </div>
            <table className="wb-report-table">
              <thead>
                <tr>
                  <th>Condition</th>
                  <th>7-Card</th>
                  <th>1 Free Mull</th>
                </tr>
              </thead>
              <tbody>
                {oh.keepableHandProbabilities.map((row) => (
                  <tr key={row.metric}>
                    <td>{row.label}</td>
                    <td>{pct(row.raw7CardProbability)}</td>
                    <td>
                      <strong>{pct(row.withFreeMulliganProbability)}</strong>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <section className="wb-report-block">
            <h3>
              Expected Mana &amp; Spell Velocity (Avg Cast Turn T
              {vel.weightedAverageCastableTurn.toFixed(2)})
            </h3>
            <table className="wb-report-table">
              <thead>
                <tr>
                  <th>Turn</th>
                  <th>Exp. Mana</th>
                  <th>Castable Spells</th>
                </tr>
              </thead>
              <tbody>
                {oh.expectedManaTimeline.slice(0, 6).map((m) => {
                  const v = vel.byTurn.find((row) => row.turn === m.turn);
                  return (
                    <tr key={m.turn}>
                      <td>T{m.turn}</td>
                      <td>
                        <strong>{m.expectedTotalMana.toFixed(2)}</strong> (
                        {m.expectedLands.toFixed(1)}L +{m.expectedFastManaBonus.toFixed(1)})
                      </td>
                      <td>{v ? `${v.castableSpellCount} (${pct(v.castableShare)})` : "-"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>

          <section className="wb-report-block">
            <h3>Commander Cast Windows</h3>
            {oh.commanderCastTurns.map((cmd) => (
              <div key={cmd.card.oracleId} className="wb-report-row">
                <CardChip card={cmd.card} suffix={`T${cmd.targetTurn}`} {...chipProps} />
                <span className="wb-caption">
                  On curve <strong>{pct(cmd.onCurveProbability)}</strong> · T+1{" "}
                  {pct(cmd.byTurnPlus1Probability)}
                </span>
              </div>
            ))}
          </section>

          <section className="wb-report-block">
            <h3>Mana Categories</h3>
            {mana.accelerationProfile.fastManaCards.length > 0 && (
              <div className="wb-report-group-block">
                <GroupTrigger
                  groupId="mana:fast-mana"
                  label="Fast Mana & Rituals"
                  oracleIds={mana.accelerationProfile.fastManaCards.map((c) => c.oracleId)}
                  {...groupProps}
                />
                <div className="wb-report-chip-list">
                  {mana.accelerationProfile.fastManaCards.map((c) => (
                    <CardChip key={c.oracleId} card={c} {...chipProps} />
                  ))}
                </div>
              </div>
            )}
            {mana.landSummary.alwaysTappedLandCards.length > 0 && (
              <div className="wb-report-group-block">
                <GroupTrigger
                  groupId="mana:always-tapped"
                  label="Always-Tapped Lands"
                  oracleIds={mana.landSummary.alwaysTappedLandCards.map((c) => c.oracleId)}
                  {...groupProps}
                />
                <div className="wb-report-chip-list">
                  {mana.landSummary.alwaysTappedLandCards.map((c) => (
                    <CardChip key={c.oracleId} card={c} {...chipProps} />
                  ))}
                </div>
              </div>
            )}
            {mana.castabilityBottlenecks.length > 0 && (
              <div className="wb-report-group-block">
                <GroupTrigger
                  groupId="mana:bottlenecks"
                  label="Castability Bottlenecks"
                  oracleIds={mana.castabilityBottlenecks.map((c) => c.card.oracleId)}
                  {...groupProps}
                />
                <div className="wb-report-chip-list">
                  {mana.castabilityBottlenecks.map((b) => (
                    <CardChip
                      key={b.card.oracleId}
                      card={b.card}
                      suffix={pct(b.producerAwareOnCurve)}
                      {...chipProps}
                    />
                  ))}
                </div>
              </div>
            )}
          </section>
        </div>
      )}

      {section === "roles" && (
        <div className="wb-report-section">
          <section className="wb-report-block">
            <GroupTrigger
              groupId="role:draw"
              label={`Card Draw & Advantage (${roles.drawAndAdvantage.repeatableOracles} repeatable)`}
              oracleIds={roles.drawAndAdvantage.cards.map((c) => c.card.oracleId)}
              {...groupProps}
            />
            <div className="wb-report-chip-list">
              {roles.drawAndAdvantage.cards.map((c) => (
                <CardChip key={c.card.oracleId} card={c.card} {...chipProps} />
              ))}
            </div>
          </section>

          <section className="wb-report-block">
            <GroupTrigger
              groupId="role:ramp"
              label="Mana Acceleration"
              oracleIds={roles.manaAcceleration.cards.map((c) => c.card.oracleId)}
              {...groupProps}
            />
            <div className="wb-report-chip-list">
              {roles.manaAcceleration.cards.map((c) => (
                <CardChip key={c.card.oracleId} card={c.card} {...chipProps} />
              ))}
            </div>
          </section>

          <section className="wb-report-block">
            <GroupTrigger
              groupId="role:interaction"
              label={`Interaction (${pct(roles.interaction.instantOrFlashRatio)} Instant/Flash)`}
              oracleIds={roles.interaction.cards.map((c) => c.card.oracleId)}
              {...groupProps}
            />
            {roles.interaction.bySubRole.map((sub) => (
              <div key={sub.subRole} className="wb-report-group-block">
                <GroupTrigger
                  groupId={`role:interaction:${sub.subRole}`}
                  label={sub.subRole}
                  oracleIds={sub.cards.map((c) => c.oracleId)}
                  {...groupProps}
                />
                <div className="wb-report-chip-list">
                  {sub.cards.map((c) => (
                    <CardChip key={c.oracleId} card={c} {...chipProps} />
                  ))}
                </div>
              </div>
            ))}
          </section>

          <section className="wb-report-block">
            <GroupTrigger
              groupId="role:flexible-tutors"
              label="Flexible Tutors"
              oracleIds={roles.tutorsAndRecursion.searchPools
                .filter((s) => s.isFlexibleTutor)
                .map((s) => s.card.oracleId)}
              {...groupProps}
            />
            <div className="wb-report-chip-list">
              {roles.tutorsAndRecursion.searchPools
                .filter((s) => s.isFlexibleTutor)
                .map((s) => (
                  <CardChip
                    key={s.card.oracleId}
                    card={s.card}
                    suffix={formatTutorTargets(s.targetCount)}
                    {...chipProps}
                  />
                ))}
            </div>
          </section>

          {roles.tutorsAndRecursion.recursionCards.length > 0 && (
            <section className="wb-report-block">
              <GroupTrigger
                groupId="role:recursion"
                label="Graveyard / Exile Recursion"
                oracleIds={roles.tutorsAndRecursion.recursionCards.map((c) => c.card.oracleId)}
                {...groupProps}
              />
              <div className="wb-report-chip-list">
                {roles.tutorsAndRecursion.recursionCards.map((c) => (
                  <CardChip key={c.card.oracleId} card={c.card} {...chipProps} />
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      {section === "plan" && (
        <div className="wb-report-section">
          {report.gamePlan.playstyleSummary && (
            <section className="wb-report-block">
              <h3>Strategic Playstyle Overview</h3>
              <p className="wb-report-lead">{report.gamePlan.playstyleSummary}</p>
            </section>
          )}

          {report.gamePlan.phases.length > 0 && (
            <section className="wb-report-block">
              <h3>Four-Phase Progression</h3>
              {report.gamePlan.phases.map((phase) => (
                <div key={phase.claimId} className="wb-report-group-block">
                  {phase.evidenceCards.length > 0 ? (
                    <GroupTrigger
                      groupId={`phase:${phase.phase}`}
                      label={phase.phase.toUpperCase()}
                      oracleIds={phase.evidenceCards.map((c) => c.oracleId)}
                      {...groupProps}
                    />
                  ) : (
                    <strong>{phase.phase.toUpperCase()}</strong>
                  )}
                  <p className="wb-caption">{phase.description}</p>
                  {phase.evidenceCards.length > 0 && (
                    <div className="wb-report-chip-list">
                      {phase.evidenceCards.slice(0, 8).map((c) => (
                        <CardChip key={c.oracleId} card={c} {...chipProps} />
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </section>
          )}

          <section className="wb-report-block">
            <h3>Primary Win / Value Paths</h3>
            {report.gamePlan.paths.map((path) => (
              <div key={path.claimId} className="wb-report-group-block">
                <GroupTrigger
                  groupId={`plan:${path.claimId}`}
                  label={
                    path.feasibility.turn7JointProbability === null
                      ? "Conditional setup; route timing unquantified"
                      : `${path.feasibility.status} · Typical ${path.feasibility.typicalViableTurn ? `T${path.feasibility.typicalViableTurn}` : "Late"} (T7 ${pct(path.feasibility.turn7JointProbability)})`
                  }
                  oracleIds={path.evidenceCards.map((c) => c.oracleId)}
                  {...groupProps}
                />
                <p className="wb-caption">{path.summary}</p>
                <div className="wb-report-chip-list">
                  {path.evidenceCards.slice(0, 8).map((c) => (
                    <CardChip key={c.oracleId} card={c} {...chipProps} />
                  ))}
                </div>
              </div>
            ))}
          </section>

          {report.discoveredEngines && report.discoveredEngines.length > 0 && (
            <section className="wb-report-block">
              <h3>Core Discovered Engines ({report.discoveredEngines.length})</h3>
              {report.discoveredEngines.map((engine) => (
                <div key={engine.engineId} className="wb-report-group-block">
                  <GroupTrigger
                    groupId={`engine:${engine.engineId}`}
                    label={`${engine.title} (${engine.engineKind.replaceAll("-", " ")})`}
                    oracleIds={engine.members.map((c) => c.oracleId)}
                    {...groupProps}
                  />
                  <p className="wb-caption">
                    <strong>Payoff / Outlet:</strong> {engine.payoffSummary}{" "}
                    <span className="wb-report-tag">
                      {engine.outletKind.replaceAll("-", " ")}
                      {engine.requiresSeparateWinOutlet ? " · needs win outlet" : ""}
                    </span>
                  </p>
                  <p className="wb-caption">{engine.reachabilitySummary}</p>
                  <div className="wb-report-chip-list">
                    {engine.members.map((c) => (
                      <CardChip key={c.oracleId} card={c} {...chipProps} />
                    ))}
                  </div>
                  <p className="wb-caption">{engine.conditionalCaveat}</p>
                </div>
              ))}
            </section>
          )}

          <section className="wb-report-block">
            <h3>Confirmed Active Combos ({report.mechanismsAndCombos.confirmedCombos.length})</h3>
            {report.mechanismsAndCombos.confirmedCombos.length === 0 ? (
              <p className="wb-caption">No confirmed active combo routes.</p>
            ) : (
              report.mechanismsAndCombos.confirmedCombos.map((combo) => (
                <div key={combo.routeId} className="wb-report-group-block">
                  <GroupTrigger
                    groupId={`combo:${combo.routeId}`}
                    label={`${combo.components.map((c) => c.name).join(" + ")}`}
                    oracleIds={combo.components.map((c) => c.oracleId)}
                    {...groupProps}
                  />
                  <p className="wb-caption">
                    {combo.turn7JointProbability === null
                      ? "Rules accepted; route timing unquantified"
                      : `${combo.feasibilityStatus} · Earliest ${combo.earliestViableTurn ? `T${combo.earliestViableTurn}` : "Late"} · T7 ${pct(combo.turn7JointProbability)}`}
                    {combo.results.length > 0 ? ` · ${combo.results.slice(0, 2).join(", ")}` : ""}
                  </p>
                  <div className="wb-report-chip-list">
                    {combo.components.map((c) => (
                      <CardChip key={c.oracleId} card={c} {...chipProps} />
                    ))}
                  </div>
                </div>
              ))
            )}
          </section>

          <section className="wb-report-block">
            <h3>Core Synergy Hubs</h3>
            {report.mechanismsAndCombos.synergyThemes.slice(0, 8).map((theme) => (
              <div
                key={`${theme.target.oracleId}:${theme.family}`}
                className="wb-report-group-block"
              >
                <GroupTrigger
                  groupId={`synergy:${theme.target.oracleId}:${theme.family}`}
                  label={`${theme.target.name} (${formatMechanismEventLabel(theme.family, theme.event)})`}
                  oracleIds={[theme.target.oracleId, ...theme.sampleMembers.map((m) => m.oracleId)]}
                  count={theme.activeSupportCount}
                  {...groupProps}
                />
                <div className="wb-report-chip-list">
                  <CardChip card={theme.target} suffix="Hub" {...chipProps} />
                  {theme.sampleMembers.slice(0, 5).map((m) => (
                    <CardChip key={m.oracleId} card={m} {...chipProps} />
                  ))}
                </div>
              </div>
            ))}
          </section>
        </div>
      )}

      {section === "matchups" && (
        <div className="wb-report-section">
          <section className="wb-report-block">
            <h3>Matchup Hate Vulnerabilities</h3>
            <p className="wb-caption">{report.vulnerabilityProfile.overallExposureSummary}</p>
            {report.vulnerabilityProfile.hateAxes.map((axis) => (
              <div key={axis.axis} className="wb-report-group-block">
                <GroupTrigger
                  groupId={`vuln:${axis.axis}`}
                  label={`${axis.label.split(" (")[0]} — ${axis.rating}`}
                  oracleIds={axis.keyExposedCards.map((c) => c.oracleId)}
                  {...groupProps}
                />
                <p className="wb-caption">{axis.rationale}</p>
                {axis.keyExposedCards.length > 0 && (
                  <div className="wb-report-chip-list">
                    {axis.keyExposedCards.map((c) => (
                      <CardChip key={c.oracleId} card={c} {...chipProps} />
                    ))}
                  </div>
                )}
              </div>
            ))}
          </section>

          <section className="wb-report-block">
            <h3>Structural Diagnostics ({report.diagnostics.length})</h3>
            {report.diagnostics.length === 0 ? (
              <p className="wb-caption">No structural bottlenecks flagged.</p>
            ) : (
              report.diagnostics.map((d) => (
                <div key={d.diagnosticId} className="wb-report-group-block">
                  {d.affectedCards.length > 0 ? (
                    <GroupTrigger
                      groupId={`diag:${d.diagnosticId}`}
                      label={`[${d.severity.toUpperCase()}] ${d.title}`}
                      oracleIds={d.affectedCards.map((c) => c.oracleId)}
                      {...groupProps}
                    />
                  ) : (
                    <strong>
                      [{d.severity.toUpperCase()}] {d.title}
                    </strong>
                  )}
                  <p className="wb-caption">{d.summary}</p>
                </div>
              ))
            )}
          </section>
        </div>
      )}

      {section === "cards" && (
        <div className="wb-report-section">
          <div className="wb-report-filter">
            <label className="wb-sr-only" htmlFor="wb-report-card-filter">
              Filter analyzed cards
            </label>
            <input
              id="wb-report-card-filter"
              type="search"
              value={cardFilter}
              onChange={(event) => setCardFilter(event.target.value)}
              placeholder="Filter by name, type, role, or tag…"
            />
          </div>
          <p className="wb-caption">
            Showing {filteredDirectory.length} of {report.cardDirectory.length} cards.
          </p>
          <ul className="wb-report-card-list">
            {filteredDirectory.map((row) => (
              <li key={`${row.zone}/${row.card.oracleId}`} className="wb-report-card-row">
                <div className="wb-report-card-row-head">
                  <CardChip
                    card={row.card}
                    suffix={row.manaCost ?? (row.isLand ? "Land" : String(row.manaValue))}
                    {...chipProps}
                  />
                  {row.onCurveCastability !== null && (
                    <span className="wb-caption">{pct(row.onCurveCastability)}</span>
                  )}
                </div>
                {(row.roles.length > 0 || row.categoryTags.length > 0) && (
                  <p className="wb-caption">
                    {[...row.categoryTags, ...row.roles].join(" · ")}
                    {row.synergyConnectionCount > 0
                      ? ` · ${row.synergyConnectionCount} synergy edges`
                      : ""}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
