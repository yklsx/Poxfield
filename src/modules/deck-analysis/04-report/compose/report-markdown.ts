import type { PlayerAnalysisReportV2 } from "../contracts";
import {
  COLOR_ORDER,
  formatAnchorRoleLabel,
  formatBracketRuleLabel,
  formatCloserCategoryLabel,
  formatCommanderDependenceLabel,
  formatDimensionLabel,
  formatFamilyLabel,
  formatFeasibilityStatusLabel,
  formatFineRoleLabel,
  formatGoalLabel,
  formatLeverCategoryLabel,
  formatMajorCategoryLabel,
  formatMechanismEventLabel,
  formatOutletCategoryLabel,
  formatPrerequisiteBucketLabel,
  formatRoleLabel,
  formatSearchStatusLabel,
  formatSituationalScopeLabel,
  formatSubRoleLabel,
  formatVerdictLabel,
  normalizeComboStepPrintedCosts,
  reportedPercent,
  sanitizePlayerProse,
} from "./report-labels";

export function renderReportMarkdownV2(report: PlayerAnalysisReportV2): string {
  const lines: string[] = [];
  const cmdNames = report.deckOverview.commanders.map((c) => c.name).join(" & ");
  const { power, bracket, confidence } = report.assessments;
  const mana = report.manaBaseAnalysis;
  const roles = report.functionalRoles;

  lines.push(`# ${report.deckOverview.deckName} — Comprehensive Commander Analysis Report`);
  lines.push("");
  lines.push(
    `**Commander(s):** ${cmdNames} | **Colors:** ${report.deckOverview.colorIdentity.join("") || "C"} | **Cards:** ${report.deckOverview.totalCards} | **Avg Nonland MV:** ${mana.averageNonlandManaValue.toFixed(2)} (Median ${mana.medianNonlandManaValue.toFixed(2)}) | **Early Spells (<=2 MV / Free):** ${(mana.earlySpellDensity * 100).toFixed(1)}%`,
  );
  lines.push("");

  // 1. Rule 0 Pre-Game Summary, Archetype & Play-Experience Profile
  lines.push("## 1. Rule 0 Pre-Game Summary, Archetype & Play Experience");
  lines.push("");
  lines.push(`> ${report.rule0Brief.headline}`);
  lines.push("");
  lines.push(
    `- **Archetype:** **${report.archetypeProfile.primaryArchetype}**${report.archetypeProfile.primaryStyle ? ` *(${report.archetypeProfile.primaryStyle})*` : ""}${report.archetypeProfile.secondaryArchetypes.length > 0 ? ` · Secondary: ${report.archetypeProfile.secondaryArchetypes.join(", ")}` : ""}${report.archetypeProfile.dominantSubtype ? ` | Dominant Subtype: ${report.archetypeProfile.dominantSubtype.subtype} (${report.archetypeProfile.dominantSubtype.count}, ${(report.archetypeProfile.dominantSubtype.share * 100).toFixed(0)}%)` : ""}`,
  );
  if (report.archetypeProfile.themeTags.length > 0) {
    lines.push(`- **Theme Tags:** ${report.archetypeProfile.themeTags.join(" · ")}`);
  }
  lines.push(`- **Pace & Win Window:** ${report.rule0Brief.winWindowSummary}`);
  lines.push(`- **Bracket:** ${report.rule0Brief.bracketSummary}`);
  if (report.rule0Brief.confirmedComboSummaries.length > 0) {
    lines.push(
      `- **Confirmed Active Combos (${report.rule0Brief.confirmedComboSummaries.length}):** ${report.rule0Brief.confirmedComboSummaries.join("; ")}`,
    );
  } else if (
    report.mechanismsAndCombos.deckWinLineReachability &&
    report.mechanismsAndCombos.deckWinLineReachability.uniqueVerifiedRouteCount > 0
  ) {
    const r = report.mechanismsAndCombos.deckWinLineReachability;
    lines.push(
      `- **Confirmed Individually Active Combos:** None above single-route threshold (${r.uniqueVerifiedRouteCount} rules-verified route(s) across ${r.mergedFamilyCount} overlapping family/families contribute to whole-deck reachability — see Section 6).`,
    );
  } else {
    lines.push("- **Confirmed Active Combos:** None active.");
  }
  lines.push(`- **Top Strengths:** ${report.rule0Brief.keyStrengths.join(" | ")}`);
  if (report.rule0Brief.keyWatchouts.length > 0) {
    lines.push("- **Key Watchouts:**");
    for (const w of report.rule0Brief.keyWatchouts) lines.push(`  - ${w}`);
  }
  lines.push("");

  lines.push(
    `### Rule 0 Play-Experience & Table Friction Profile (**${report.playExperienceProfile.overallFrictionTier}** — ${report.playExperienceProfile.totalFlaggedCards} Flagged Card(s))`,
  );
  lines.push("");
  lines.push(`> *${report.playExperienceProfile.disclaimer}*`);
  lines.push("");
  if (report.playExperienceProfile.categories.length > 0) {
    lines.push("| Category | Count | Cards |");
    lines.push("|---|---:|---|");
    for (const cat of report.playExperienceProfile.categories) {
      lines.push(
        `| **${cat.label}** | ${cat.count} | ${cat.cards.map((c) => c.name).join(", ")} |`,
      );
    }
  } else {
    lines.push(
      "- No high-friction table mechanics (fast mana rocks, free spells, efficient tutors, stax locks, extra turns, MLD, or 2-card combos) detected.",
    );
  }
  lines.push("");

  // 2. Power, Six-Dimension Drivers, Bracket Audit & Confidence
  lines.push("## 2. Power Estimate, Commander Bracket & Evidence Confidence");
  lines.push("");
  const evalModeLabel =
    power.evaluationMode === "full-evaluation"
      ? "Full structural analysis"
      : "Degraded structural analysis";
  lines.push("| Metric | Result | Details |");
  lines.push("|---|---|---|");
  lines.push(
    `| **Heuristic Power** | **${power.pointEstimate.toFixed(2)}** (${power.interval.low.toFixed(2)}–${power.interval.high.toFixed(2)}) | Uncalibrated heuristic (${evalModeLabel}) |`,
  );
  lines.push(
    `| **Commander Bracket** | **Bracket ${bracket.recommendedBracket}** (Objective Floor ${bracket.floorBracket}) | Official Commander Bracket Rules — ${bracket.gameChangerCount} Game Changer(s), ${bracket.activeTwoCardComboCount} active 2-card combo(s) |`,
  );
  const confDetails = confidence.playerSummary
    ? confidence.playerSummary
    : `Rules clarity ${(confidence.pillars.auditResolution * 100).toFixed(0)}% · Card coverage ${(confidence.pillars.projectionCoverage * 100).toFixed(0)}% · Plan support ${(confidence.pillars.feasibilitySupport * 100).toFixed(0)}% · Estimate stability ${(confidence.pillars.perturbationStability * 100).toFixed(0)}%`;
  lines.push(
    `| **Evidence Confidence** | **${confidence.level.toUpperCase()}** (${(confidence.score * 100).toFixed(1)}%) | ${confDetails} |`,
  );
  lines.push("");

  if (power.rangeDrivers) {
    lines.push("### Performance Range Drivers (Structural, Uncalibrated)");
    lines.push("");
    lines.push(
      `- **Upside (${power.pointEstimate.toFixed(2)} → ${power.interval.high.toFixed(2)}):** ${power.rangeDrivers.upside.map((d) => d.summary).join(" ")}`,
    );
    lines.push(
      `- **Downside (${power.pointEstimate.toFixed(2)} → ${power.interval.low.toFixed(2)}):** ${power.rangeDrivers.downside.map((d) => d.summary).join(" ")}`,
    );
    lines.push("");
  }

  lines.push("### Six-Dimension Profile & Quantitative Drivers");
  lines.push("");
  lines.push("| Dimension | Score (/10) | Key Analytical Drivers |");
  lines.push("|---|---:|---|");
  for (const exp of power.dimensionExplanations) {
    lines.push(`| **${exp.label}** | **${exp.score.toFixed(2)}** | ${exp.drivers.join("; ")} |`);
  }
  lines.push("");

  lines.push("### Official Commander Bracket Audit");
  lines.push("");
  if (bracket.ruleFloorMismatchNote) {
    lines.push(`- **Rule 0 Floor vs. Gameplay Notice:** ${bracket.ruleFloorMismatchNote}`);
  } else if (bracket.recommendedBracket > bracket.floorBracket && bracket.floorBracket >= 2) {
    lines.push(
      `- **Gameplay Performance Elevation:** Recommended **Bracket ${bracket.recommendedBracket}** based on objective gameplay pace, tutoring, interaction, and closing pressure (above official rule floor Bracket ${bracket.floorBracket}).`,
    );
  }
  if (bracket.gameChangerCards.length > 0) {
    lines.push(
      `- **Official Game Changers (${bracket.gameChangerCount}):** ${bracket.gameChangerCards.map((c) => c.name).join(", ")}`,
    );
  } else {
    lines.push("- **Official Game Changers (0):** None detected.");
  }
  lines.push(
    `- **cEDH (Bracket 5) Structural Profile:** ${bracket.cedhProfileMetrics.qualified ? "**QUALIFIED (Bracket 5)**" : "Not qualified"} — ${bracket.cedhProfileMetrics.gameChangers} Game Changers, avg MV ${bracket.cedhProfileMetrics.averageNonlandManaValue.toFixed(2)}, ${bracket.cedhProfileMetrics.fastManaZeroOneMvCount} Fast Mana sources, ${bracket.cedhProfileMetrics.cheapOrFreeInteractionCount} cheap/free interaction spells, fast win clock: ${bracket.cedhProfileMetrics.hasFastWinClock ? "yes" : "no"}`,
  );
  if (bracket.hits.length > 0) {
    lines.push("- **Triggered Bracket Rules:**");
    for (const hit of bracket.hits) {
      const cardNames = hit.cards.length > 0 ? ` — ${hit.cards.map((c) => c.name).join(", ")}` : "";
      lines.push(
        `  - **${formatBracketRuleLabel(hit.rule)}** (Floor >= ${hit.minimumBracket}): ${hit.description}${cardNames}`,
      );
    }
  }
  if (bracket.adjustmentLevers.length > 0) {
    lines.push("- **Bracket Adjustment Levers:**");
    for (const lever of bracket.adjustmentLevers) {
      lines.push(`  - ${lever.summary}`);
    }
  }
  lines.push("");

  // 3. Mana Base, Curve, Color Balance & Castability Deep-Dive
  lines.push("## 3. Mana Base, Curve, Color Balance & Castability Deep-Dive");
  lines.push("");
  lines.push("### Deck Composition & Mana Curve");
  lines.push("");
  const typeCountSum = mana.typeBreakdown.reduce((s, t) => s + t.count, 0);
  const multiTypeNote =
    typeCountSum > report.deckOverview.totalCards
      ? " *(multi-type cards counted under each card type, matching Moxfield conventions)*"
      : "";
  lines.push(
    `- **Card Types:** ${mana.typeBreakdown.map((t) => `${t.cardType}: ${t.count} (${(t.share * 100).toFixed(0)}%)`).join(" | ")}${multiTypeNote}`,
  );
  const hasSplitOrRoomCards = report.cardDirectory.some(
    (c) => !c.isLand && c.card.name.includes(" // ") && /Room|Split/i.test(c.typeLine),
  );
  const curveMvNote = hasSplitOrRoomCards
    ? " *(Split/Room cards plotted by cheaper castable half)*"
    : "";
  lines.push(
    `- **Mana Curve (Nonlands):** ${mana.manaCurve.map((b) => `MV ${b.bucket}: ${b.count}`).join(" | ")}${curveMvNote}`,
  );
  if (mana.manaValueProfile) {
    const mvp = mana.manaValueProfile;
    const mvNotes: string[] = [];
    if (Math.abs(mvp.rulesAvgMv - mvp.castableAvgMv) >= 0.2) {
      mvNotes.push(
        `Castable Avg MV **${mvp.castableAvgMv.toFixed(2)}** vs Official Rules Avg MV **${mvp.rulesAvgMv.toFixed(2)}** (CR 709.4/715.4/712.8a; ${mvp.highRulesMvCount} card(s) with rules MV >= 6)`,
      );
    }
    if (mvp.zeroSpentSpellCount > 0) {
      mvNotes.push(`**${mvp.zeroSpentSpellCount}** spell(s) castable for 0 mana spent`);
    }
    if (mvp.caresAboutCardRulesMvCards.length > 0) {
      mvNotes.push(
        `Card-MV payoffs: ${mvp.caresAboutCardRulesMvCards.map((c) => c.name).join(", ")}`,
      );
    }
    if (mvp.caresAboutSpellStackMvCards.length > 0) {
      mvNotes.push(
        `Spell-MV payoffs: ${mvp.caresAboutSpellStackMvCards.map((c) => c.name).join(", ")}`,
      );
    }
    if (mvp.caresAboutManaSpentCards.length > 0) {
      mvNotes.push(
        `Mana-spent sensitive: ${mvp.caresAboutManaSpentCards.map((c) => c.name).join(", ")}`,
      );
    }
    if (mvNotes.length > 0) {
      lines.push(`- **Rules vs. Castable Mana Value:** ${mvNotes.join(" · ")}`);
    }
  }
  if (mana.freeAlternativeCostSpells.length > 0) {
    lines.push(
      `- **Free Alternative-Cost Spells (${mana.freeAlternativeCostSpells.length}):** ${mana.freeAlternativeCostSpells.map((c) => c.name).join(", ")}`,
    );
  }
  lines.push("");

  const oh = report.openingHandProfile;
  lines.push("### Turns 1–6 Land Drops & Expected Mana Timeline");
  lines.push("");
  const nonManaLandDiff =
    mana.landSummary.frontLandCount +
    mana.landSummary.mdfcBackLandCount -
    mana.landSummary.totalLandSources;
  const nonManaLandNote =
    nonManaLandDiff > 0 ? ` − ${nonManaLandDiff} non-mana utility land(s)` : "";
  lines.push(
    `- **Land Breakdown:** ${mana.landSummary.totalLandSources} mana-producing land sources (${mana.landSummary.frontLandCount} front lands + ${mana.landSummary.mdfcBackLandCount} MDFC backs${nonManaLandNote}) — **${mana.landSummary.untappedLands} untapped**, ${mana.landSummary.conditionalTappedLands} conditional-tapped, **${mana.landSummary.alwaysTappedLands} always-tapped**, ${mana.landSummary.fetchLands} fetchlands, ${mana.landSummary.bounceLands} bounce lands, ${mana.landSummary.nonlandProducers} nonland mana producers.`,
  );
  if (mana.openingManaProfile) {
    const omp = mana.openingManaProfile;
    const riskLabel =
      omp.screwRiskLevel === "none"
        ? "Contained"
        : omp.screwRiskLevel === "warning"
          ? "Moderate"
          : "High";
    const frictionNote =
      omp.landDiscardFrictionCards.length > 0
        ? ` · Land-discard friction: ${omp.landDiscardFrictionCards.map((c) => c.name).join(", ")}`
        : "";
    lines.push(
      `- **Opening Mana & M1 Mulligan Risk (${riskLabel}):** **${omp.effectiveOpeningManaSources.toFixed(1)}** effective opening sources (${omp.totalLandSources} lands + ${omp.weightedFastManaSources.toFixed(2)} weighted fast mana) · Keepable rate with 1 free mulligan: **${((1 - omp.mulliganAdjustedUnkeepableProb) * 100).toFixed(1)}%** (effective screw risk ${(omp.effectiveScrewRisk * 100).toFixed(1)}%)${frictionNote}.`,
    );
  }
  if (mana.landSummary.alwaysTappedLandCards.length > 0) {
    lines.push(
      `- **Always-Tapped Lands (${mana.landSummary.alwaysTappedLandCards.length}):** ${mana.landSummary.alwaysTappedLandCards.map((c) => c.name).join(", ")}`,
    );
  }
  if (mana.landSummary.entryUntappers.length > 0) {
    lines.push(
      `- **Entry Untappers Active:** ${mana.landSummary.entryUntappers.map((c) => c.name).join(", ")}`,
    );
  }
  if (mana.landSummary.battlefieldLandGrants.length > 0) {
    lines.push(
      `- **Battlefield Land-Type Grants:** ${mana.landSummary.battlefieldLandGrants.map((g) => `${g.source.name} (${g.grantedSubtypes.join("/")})`).join("; ")}`,
    );
  }
  lines.push("");

  // H1-a: Single merged Turns 1–6 Land Drops & Expected Mana Timeline table.
  const landDropByTurn = new Map(mana.landDropTimeline.map((l) => [l.turn, l.probability]));
  lines.push(
    "| Turn | Land Drop % | Expected Lands | Fast Mana Bonus | Expected Total Mana | Commander / Curve Window |",
  );
  lines.push("|---|---:|---:|---:|---:|---|");
  const fmtCmdPct = (p: number, decimals = 1, allowZeroPlus = false): string => {
    const pct = p * 100;
    const base = `${pct.toFixed(decimals)}%`;
    if (pct >= 99.95) return base;
    if (!allowZeroPlus && pct <= 0.04) return base;
    return `${base}+`;
  };
  for (const m of oh.expectedManaTimeline) {
    const ldProb = landDropByTurn.get(m.turn);
    const ldText = ldProb !== undefined ? `${(ldProb * 100).toFixed(1)}%` : "-";
    const cmdMilestones = oh.commanderCastTurns
      .filter((cmd) => cmd.targetTurn === m.turn)
      .map(
        (cmd) => `${cmd.card.name} on curve (**${fmtCmdPct(cmd.onCurveProbability, 0, true)}**)`,
      );
    lines.push(
      `| **Turn ${m.turn}** | ${ldText} | ${m.expectedLands.toFixed(2)} | +${m.expectedFastManaBonus.toFixed(2)} | **${m.expectedTotalMana.toFixed(2)}** | ${cmdMilestones.join("; ") || "-"} |`,
    );
  }
  lines.push("");
  if (oh.commanderCastTurns.length > 0) {
    lines.push("| Commander | Cost | On-Curve Turn | By T-1 | On-Curve % | By T+1 | By T+2 |");
    lines.push("|---|---|---:|---:|---:|---:|---:|");
    for (const cmd of oh.commanderCastTurns) {
      const minus1Prob =
        cmd.byTurnMinus1Probability !== undefined
          ? cmd.byTurnMinus1Probability
          : cmd.targetTurn > 1
            ? (cmd.byTurn?.find((pt) => pt.turn === cmd.targetTurn - 1)?.probability ?? null)
            : null;
      const minus1Text = minus1Prob !== null ? fmtCmdPct(minus1Prob, 1, true) : "—";
      lines.push(
        `| **${cmd.card.name}** | \`${cmd.manaCost ?? "-"}\` | T${cmd.targetTurn} | ${minus1Text} | **${fmtCmdPct(cmd.onCurveProbability, 1, true)}** | ${fmtCmdPct(cmd.byTurnPlus1Probability, 1, true)} | ${fmtCmdPct(cmd.byTurnPlus2Probability, 1, true)} |`,
      );
    }
    for (const cmd of oh.commanderCastTurns) {
      if (cmd.byTurn && cmd.byTurn.length > 0) {
        const turnSummary = cmd.byTurn
          .map(
            (pt) =>
              `T${pt.turn}: **${fmtCmdPct(pt.probability, 1, pt.turn >= Math.max(1, cmd.targetTurn - 1))}**`,
          )
          .join(" | ");
        lines.push(`- **${cmd.card.name} Cast Probability by Turn:** ${turnSummary}`);
      }
    }
    lines.push(
      "> *Note: Commander cast probabilities marked with `+` are conservative baselines; actual odds in real games are typically slightly higher because land-search ramp spells and fetchland color fixing are not fully modeled in the base mana curve.*",
    );
    lines.push("");
  }

  lines.push("### Color Pip Demand vs. Mana Source Supply");
  lines.push("");
  lines.push(
    "| Color | Pip Demand | Pip Share | Land Sources | Nonland Producers | Total Sources |",
  );
  lines.push("|---|---:|---:|---:|---:|---:|");
  for (const col of mana.colorBreakdown) {
    lines.push(
      `| **${col.color}** | ${col.pipDemand.toFixed(1)} | ${(col.pipShare * 100).toFixed(1)}% | ${col.landSources} | ${col.producerSources} | **${col.totalSources}** |`,
    );
  }
  lines.push("");

  lines.push("### Mana Acceleration & Cost Reduction Profile");
  lines.push("");
  lines.push(
    `- **Producers by Speed:** Fast Mana (Mana-Positive / 0-MV / Fast Lands): **${mana.accelerationProfile.fastManaZeroOneMvCount}** | 2 MV Ramp: **${mana.accelerationProfile.twoMvRampCount}** | 3+ MV Ramp: **${mana.accelerationProfile.threePlusMvRampCount}** | One-Shot Rituals/Bursts: **${mana.accelerationProfile.ritualBurstCount}** | Cost Reducers: **${mana.accelerationProfile.costReductionCount}**`,
  );
  if (mana.accelerationProfile.fastManaCards.length > 0) {
    lines.push(
      `- **Fast Mana Cards:** ${mana.accelerationProfile.fastManaCards.map((c) => c.name).join(", ")}`,
    );
  }
  if (mana.accelerationProfile.costReductionSummaries.length > 0) {
    const crText = mana.accelerationProfile.costReductionSummaries
      .map((cr) => {
        const countStr =
          cr.matchingCopyCount !== undefined && cr.matchingCopyCount !== cr.matchingCardCount
            ? `${cr.matchingCopyCount} copies / ${cr.matchingCardCount} unique card(s)`
            : `${cr.matchingCardCount} card(s)`;
        return `${cr.card.name} (-{${cr.genericAmount}} across ${countStr})`;
      })
      .join("; ");
    lines.push(`- **Cost Reducers:** ${crText}`);
  }
  lines.push("");

  // B3: Compact Situational Self-Cost-Reduction summary table.
  if (mana.situationalCostSpells && mana.situationalCostSpells.length > 0) {
    lines.push("### Situational Self-Cost-Reduction Spells");
    lines.push("");
    lines.push("| Card | Printed | Discount Condition & Scope | Typical Reduced Floor |");
    lines.push("|---|---|---|---|");
    for (const sc of mana.situationalCostSpells) {
      const bestScen = sc.scenarios[sc.scenarios.length - 1];
      const floorText = bestScen
        ? `\`${bestScen.effectiveManaCost}\` (**${(bestScen.producerAwareProbability * 100).toFixed(0)}%** by T${bestScen.targetTurn})`
        : `${(sc.unconditionalOnCurveProbability * 100).toFixed(0)}%`;
      lines.push(
        `| **${sc.card.name}** | \`${sc.printedCost ?? "-"}\` (MV ${sc.printedManaValue}) | ${sc.reductionTarget} *(${sc.scopeLabel})* | ${floorText} |`,
      );
    }
    lines.push("");
  }

  // B4-a: Single producer-aware On-Curve % column for castability bottlenecks.
  if (mana.castabilityBottlenecks.length > 0) {
    lines.push("### Hardest-to-Cast On-Curve Spells (Castability Bottlenecks)");
    lines.push("");
    lines.push("| Card | Cost | Target Turn | On-Curve % |");
    lines.push("|---|---|---:|---:|");
    for (const b of mana.castabilityBottlenecks) {
      lines.push(
        `| ${b.card.name} | \`${b.manaCost ?? "-"}\` | T${b.targetTurn} | **${(b.producerAwareOnCurve * 100).toFixed(1)}%** |`,
      );
    }
    lines.push("");
  }

  lines.push("### Opening Hand Simulator (7-Card & 1 Free Commander London Mulligan)");
  lines.push("");
  lines.push(
    `- **Opening 7-Card Land Distribution (${oh.totalLandSources}/${oh.librarySize} library):** 0–1 Lands (Screw): **${(oh.landBuckets.zeroToOne * 100).toFixed(1)}%** | **2–4 Lands (Keepable): ${(oh.landBuckets.twoToFour * 100).toFixed(1)}%** | 5+ Lands (Flood): **${(oh.landBuckets.fivePlus * 100).toFixed(1)}%**`,
  );
  lines.push("");
  lines.push(
    "| Opening Hand Condition | Copies in Library | Raw 7-Card Prob | With 1 Free Mulligan |",
  );
  lines.push("|---|---:|---:|---:|");
  for (const row of oh.keepableHandProbabilities) {
    lines.push(
      `| ${row.label} | ${row.countInLibrary} | ${(row.raw7CardProbability * 100).toFixed(1)}% | **${(row.withFreeMulliganProbability * 100).toFixed(1)}%** |`,
    );
  }
  lines.push("");

  // Compressed single-line Early-Game Spell Velocity summary.
  const vel = report.velocityProfile;
  const velParts = [2, 3, 4]
    .map((t) => vel.byTurn.find((v) => v.turn === t))
    .filter((v): v is NonNullable<typeof v> => Boolean(v))
    .map((v) => `**T${v.turn}:** ${v.castableSpellCount} (${(v.castableShare * 100).toFixed(0)}%)`);
  lines.push(
    `### Early-Game Spell Velocity (Weighted Avg Reliable Cast Turn: **T${vel.weightedAverageCastableTurn.toFixed(2)}**)`,
  );
  lines.push("");
  lines.push(`- Reliably castable (>=70%) nonland spells: ${velParts.join(" · ")}.`);
  lines.push("");

  // 4. Functional Roles, Interaction Matrix, Tutors & Closers
  lines.push("## 4. Functional Roles, Interaction Suite, Tutors & Closers");
  lines.push("");
  lines.push(
    `- **Card Draw & Advantage (${roles.drawAndAdvantage.totalOracles} total — ${roles.drawAndAdvantage.repeatableOracles} repeatable draw, ${roles.drawAndAdvantage.oneShotOracles} one-shot / selection${roles.drawAndAdvantage.commandZoneDrawEngines.length > 0 ? `, Command Zone: ${roles.drawAndAdvantage.commandZoneDrawEngines.map((c) => c.name).join(", ")}` : ""}):** ${roles.drawAndAdvantage.cards.map((c) => `${c.card.name} (${c.manaValue}${c.repeatable ? "★" : ""})`).join(", ") || "None"}`,
  );
  lines.push(
    `- **Mana Acceleration (${roles.manaAcceleration.totalOracles}):** ${roles.manaAcceleration.cards.map((c) => `${c.card.name} (${c.manaValue})`).join(", ") || "None"}`,
  );
  lines.push(
    `- **Interaction Suite (${roles.interaction.totalOracles} — ${(roles.interaction.instantOrFlashRatio * 100).toFixed(1)}% Instant/Flash, avg effective MV ${roles.interaction.averageEffectiveManaValue.toFixed(2)}):**`,
  );
  for (const sub of roles.interaction.bySubRole) {
    lines.push(
      `  - **${formatSubRoleLabel(sub.subRole)}** (${sub.count}): ${sub.cards.map((c) => c.name).join(", ")}`,
    );
  }
  if (roles.interaction.freeInteractionCards.length > 0) {
    lines.push(
      `  - *Free Alt-Cost Interaction:* ${roles.interaction.freeInteractionCards.map((c) => c.name).join(", ")}`,
    );
  }
  if (roles.decisiveNonComboClosers.length > 0) {
    lines.push(
      `- **Decisive Non-Combo Closers (${roles.decisiveNonComboClosers.length}):** ${roles.decisiveNonComboClosers.map((c) => `${c.card.name} (${formatCloserCategoryLabel(c.category)}${c.tutorableInDeck ? ", tutorable" : ""})`).join(", ")}`,
    );
  }
  lines.push("");

  if (roles.tutorsAndRecursion.searchPools.length > 0) {
    lines.push("### Tutors & Library Search Target Pools");
    lines.push("");
    lines.push("| Card | MV | Type | Match Scope | Valid Targets | Sample Targets |");
    lines.push("|---|---:|---|---|---:|---|");
    for (const sp of roles.tutorsAndRecursion.searchPools) {
      const sample = sp.sampleTargets.map((t) => t.name).join(", ");
      const targetLabel =
        sp.targetCount === null
          ? "dynamic"
          : sp.targetCount >= report.openingHandProfile.librarySize
            ? "any card"
            : String(sp.targetCount);
      const cardDisplay = sp.abilityLabel ? `${sp.card.name} *(${sp.abilityLabel})*` : sp.card.name;
      const mvDisplay =
        sp.manaValue === 0 && sp.activationManaCost !== undefined && sp.activationManaCost > 0
          ? `0 (act. ${sp.activationManaCost})`
          : String(sp.manaValue);
      lines.push(
        `| ${cardDisplay} | ${mvDisplay} | ${sp.isFlexibleTutor ? "Flexible Tutor" : "Land / Narrow"} | ${formatSearchStatusLabel(sp.status)} | ${targetLabel} | ${sample || "-"} |`,
      );
    }
    lines.push("");
  }
  if (roles.tutorsAndRecursion.recursionCards.length > 0) {
    lines.push(
      `- **Graveyard / Exile Recursion (${roles.tutorsAndRecursion.recursionCards.length}):** ${roles.tutorsAndRecursion.recursionCards.map((c) => `${c.card.name} (${c.manaValue})`).join(", ")}`,
    );
    lines.push("");
  }

  if (roles.fineRoleSummary && roles.fineRoleSummary.length > 0) {
    lines.push("### Detailed Functional Role Breakdown");
    lines.push("");
    lines.push("| Category | Role | Cards | Notes |");
    lines.push("|---|---|---:|---|");
    for (const entry of roles.fineRoleSummary) {
      const sample = entry.cards
        .slice(0, 6)
        .map((c) => c.name)
        .join(", ");
      const more = entry.cards.length > 6 ? `, +${entry.cards.length - 6} more` : "";
      const noteText = [sample + more, entry.traitsNote ? `*(${entry.traitsNote})*` : ""]
        .filter(Boolean)
        .join(" ");
      lines.push(`| ${entry.majorLabel} | **${entry.fineLabel}** | ${entry.count} | ${noteText} |`);
    }
    lines.push("");
  }

  // 5. Four-Phase Game Plan & Feasibility Timelines (standalone T6 Board Presence table removed; contextual notes integrated only where relevant)
  lines.push("## 5. Game Plan & Feasibility Timelines");
  lines.push("");
  if (report.gamePlan.playstyleSummary) {
    lines.push("### Strategic Playstyle Overview");
    lines.push("");
    lines.push(report.gamePlan.playstyleSummary);
    lines.push("");
  }
  lines.push("### Four-Phase Progression");
  lines.push("");
  for (const ph of report.gamePlan.phases) {
    const ev = ph.evidenceCards.map((c) => c.name).join(", ");
    lines.push(
      `- **${ph.phase.toUpperCase()}**: ${ph.description}${ev ? ` *(Key cards: ${ev})*` : ""}`,
    );
  }
  lines.push("");

  lines.push("### Primary Win / Value Paths & Joint Feasibility");
  lines.push("");
  lines.push(
    "> *Window note: Turn numbers below measure when the primary game-plan engine and key role pieces are jointly assembled and castable (earliest = >=25% chance, typical = >=50% chance; distinct from assembling a specific multi-card combo line in Section 6).*",
  );
  lines.push("");
  for (const path of report.gamePlan.paths) {
    const turnStr =
      path.feasibility.typicalViableTurn !== null
        ? `Typical T${path.feasibility.typicalViableTurn} (Earliest T${path.feasibility.earliestViableTurn ?? "?"})`
        : path.feasibility.earliestViableTurn !== null
          ? `Earliest T${path.feasibility.earliestViableTurn}`
          : "Late / Conditional";
    lines.push(`#### ${path.summary}`);
    lines.push(
      `- **Status:** ${formatFeasibilityStatusLabel(path.feasibility.status)} | **Window:** ${turnStr} | **T5:** ${reportedPercent(path.feasibility.turn5JointProbability, 1)} | **T7:** ${reportedPercent(path.feasibility.turn7JointProbability, 1)} | **T10:** ${reportedPercent(path.feasibility.turn10JointProbability, 1)} | **Commander:** ${formatCommanderDependenceLabel(path.commanderDependence)} (Fragility ${reportedPercent(path.feasibility.commanderTaxFragility, 1)}, after 1/2 removals: ${reportedPercent(path.feasibility.commanderTaxAfterOneRemoval, 0)} / ${reportedPercent(path.feasibility.commanderTaxAfterTwoRemovals, 0)})`,
    );
    if (path.keySlots.length > 0) {
      const manaSuffix =
        path.manaThreshold !== null ? ` *(Est. Mana Threshold: ~${path.manaThreshold})*` : "";
      lines.push(
        `- **Modeled Anchor Pieces:** ${path.keySlots.map((c) => c.name).join(", ")}${manaSuffix}`,
      );
    }
    if (path.evidenceCards.length > 0) {
      lines.push(`- **Key Cards:** ${path.evidenceCards.map((c) => c.name).join(", ")}`);
    }
    if (path.actions.length > 0) lines.push(`- **Core Actions:** ${path.actions.join(" → ")}`);
    if (path.interruptions.length > 0)
      lines.push(`- **Vulnerabilities:** ${path.interruptions.join("; ")}`);
    lines.push(`- **Recovery Plan:** ${path.recovery}`);
    if (path.feasibility.blockingFactors.length > 0) {
      lines.push(
        `- **Feasibility Notes:** ${path.feasibility.blockingFactors.map((bf) => bf.replace(/\bstax self-conflict edge\(s\)/g, "self-stax conflict(s)").replace(/\bsymmetric wipe edge\(s\)/g, "symmetric board-wipe risk(s)")).join(" ")}`,
      );
    }
    lines.push("");
  }

  if (report.gamePlan.mulliganGuide || (report.gamePlan.sequencingTips?.length ?? 0) > 0) {
    lines.push("### Mulligan & Piloting Guidance");
    lines.push("");
    if (report.gamePlan.mulliganGuide) {
      lines.push("**Keepable Opening Hands:**");
      for (const item of report.gamePlan.mulliganGuide.keepCriteria) {
        lines.push(`- ${item}`);
      }
      lines.push("**Hands to Mulligan (Traps):**");
      for (const item of report.gamePlan.mulliganGuide.shipCriteria) {
        lines.push(`- ${item}`);
      }
      if (report.gamePlan.mulliganGuide.evidenceCards.length > 0) {
        lines.push(
          `- *Key Referenced Cards:* ${report.gamePlan.mulliganGuide.evidenceCards.map((c) => c.name).join(", ")}`,
        );
      }
      lines.push("");
    }
    if (report.gamePlan.sequencingTips && report.gamePlan.sequencingTips.length > 0) {
      lines.push("**Key Sequencing & Play-Order Tips:**");
      for (const tip of report.gamePlan.sequencingTips) {
        const refNames = tip.evidenceCards.map((c) => c.name).join(", ");
        lines.push(`- ${tip.tip}${refNames ? ` *(${refNames})*` : ""}`);
      }
      lines.push("");
    }
  }

  if (report.gamePlan.actionableWatchouts && report.gamePlan.actionableWatchouts.length > 0) {
    lines.push("### Actionable Deckbuilding & Play Watchouts");
    lines.push("");
    for (const w of report.gamePlan.actionableWatchouts) {
      const refNames = w.cards.map((c) => c.name).join(", ");
      lines.push(
        `- **[${w.severity.toUpperCase()} · ${w.category}] ${w.title}:** ${w.detail}${refNames ? ` *(${refNames})*` : ""}`,
      );
    }
    lines.push("");
  }

  if (
    report.gamePlan.revisionNotes.length > 0 ||
    (report.gamePlan.crossBranchCaveats?.length ?? 0) > 0
  ) {
    lines.push("### Strategy Caveats & Interaction Notes");
    lines.push("");
    for (const note of report.gamePlan.revisionNotes) {
      lines.push(`- **Plan Note:** ${note}`);
    }
    for (const caveat of report.gamePlan.crossBranchCaveats ?? []) {
      lines.push(`- **Key Interaction Caveat:** ${caveat}`);
    }
    lines.push("");
  }

  if (report.discoveredEngines !== undefined) {
    lines.push("## Core Discovered Engines");
    lines.push("");
    if (report.discoveredEngines.length === 0) {
      lines.push(
        "No additional multi-card deck engines beyond the standard synergy and known-combo networks were accepted for this snapshot.",
      );
      lines.push("");
    } else {
      for (const eng of report.discoveredEngines) {
        const memberNames = eng.members.map((m) => m.name).join(", ");
        lines.push(`### ${eng.title} *(${eng.engineKind.replace(/-/g, " ")})*`);
        lines.push(`- **Participating Cards:** ${memberNames}`);
        lines.push(`- **Enabling Conditions:** ${eng.enablingConditions.join("; ")}`);
        lines.push(
          `- **Payoff / Outlet:** ${eng.payoffSummary} *(Outlet: ${eng.outletKind.replace(/-/g, " ")}${eng.requiresSeparateWinOutlet ? " — requires a separate win condition" : ""})*`,
        );
        lines.push(`- **Interruption / Failure Points:** ${eng.interruptionPoints.join("; ")}`);
        lines.push(`- **Conditional Reachability:** ${eng.reachabilitySummary}`);
        lines.push(`- *Note:* ${eng.conditionalCaveat}`);
        lines.push("");
      }
    }
  }

  // 6. Combos, Synergy Network, Chains & Anti-Synergies
  lines.push("## 6. Combos, Synergy Network & Anti-Synergy Analysis");
  lines.push("");
  const mechSum = report.mechanismsAndCombos.summary;
  lines.push(
    `**Synergy Overview:** ${mechSum.totalSynergyRelations} card synergies${mechSum.absorbedSynergyRelations > 0 ? ` (${mechSum.absorbedSynergyRelations} overlapping with combo lines)` : ""}, ${mechSum.totalAntiSynergyRelations} self-conflict interaction(s), ${mechSum.totalEquivalenceGroups} synergy hub group(s)${mechSum.totalMultiHopChains > 0 ? `, ${mechSum.totalMultiHopChains} multi-card engine chain(s)` : ""}.`,
  );
  if (mechSum.familyBreakdown.length > 0) {
    lines.push(
      `- **Top Synergy Patterns:** ${mechSum.familyBreakdown
        .slice(0, 10)
        .map((f) => `${formatFamilyLabel(f.family)} (${f.relationCount})`)
        .join(" | ")}`,
    );
  }
  lines.push("");

  const reach = report.mechanismsAndCombos.deckWinLineReachability;
  if (reach && reach.uniqueVerifiedRouteCount > 0) {
    lines.push(
      `### Whole-Deck Winning-Line Reachability (${reach.uniqueVerifiedRouteCount} Rules-Verified Route(s) → ${reach.mergedFamilyCount} Deduplicated Family/Families)`,
    );
    lines.push("");
    lines.push(
      `> *Evaluates the chance that **at least one** rules-verified combo line is assembled and castable by a given turn — deduplicating shared cores, merging interchangeable pieces, enforcing single-use tutor limits, and separating repeatable resource loops from direct-win or outlet-converted lines. Threshold definitions: "Earliest" = first turn reaching >=25% probability; "Typical" = first turn reaching >=50% probability. ${reach.precisionNote}*`,
    );
    lines.push("");
    const engTurn =
      reach.earliestAnyEngineTurn !== null
        ? `T${reach.earliestAnyEngineTurn} (>=25%)${reach.typicalAnyEngineTurn ? ` / T${reach.typicalAnyEngineTurn} (>=50%)` : ""}`
        : "Below 25% through T10";
    const winTurn =
      reach.earliestAnyWinLineTurn !== null
        ? `T${reach.earliestAnyWinLineTurn} (>=25%)${reach.typicalAnyWinLineTurn ? ` / T${reach.typicalAnyWinLineTurn} (>=50%)` : ""}`
        : "Below 25% through T10";
    lines.push(
      `- **Any Verified Combo Engine Online:** ${engTurn} | **Any Winning Line (Direct Win or Engine + Outlet):** ${winTurn}`,
    );
    if (reach.sharedBottleneckCards.length > 0) {
      lines.push(
        `- **Shared Structural Bottleneck Piece(s) (removing severs multiple lines):** ${reach.sharedBottleneckCards.map((c) => c.name).join(", ")}`,
      );
    }
    if (reach.deckOutletCards.length > 0) {
      lines.push(
        `- **Detected Deck Win Outlets (for resource loops):** ${reach.deckOutletCards.map((c) => c.name).join(", ")}`,
      );
    }
    lines.push("");

    const keyTurns = [3, 5, 7, 10]
      .map((t) => reach.timeline.find((pt) => pt.turn === t))
      .filter((pt): pt is NonNullable<typeof pt> => Boolean(pt));
    if (keyTurns.length > 0) {
      lines.push(
        "| Turn | Any Engine [Lower / Est / Upper] | Any Winning Line (incl. Outlet) [Lower / Est / Upper] |",
      );
      lines.push("|---|---:|---:|");
      for (const pt of keyTurns) {
        lines.push(
          `| **Turn ${pt.turn}** | ${(pt.anyEngineLowerBound * 100).toFixed(1)}% / **${(pt.anyEngineEstimate * 100).toFixed(1)}%** / ${(pt.anyEngineUpperBound * 100).toFixed(1)}% | ${(pt.anyWinLineLowerBound * 100).toFixed(1)}% / **${(pt.anyWinLineEstimate * 100).toFixed(1)}%** / ${(pt.anyWinLineUpperBound * 100).toFixed(1)}% |`,
        );
      }
      lines.push("");
    }

    if (reach.families.length > 0) {
      lines.push(
        "| Deduplicated Family (Core + Interchangeable Slots) | Routes | Output Type | Mana | T7 Engine % | T7 Win % | T10 Win % |",
      );
      lines.push("|---|---:|---|---:|---:|---:|---:|");
      for (const fam of reach.families) {
        const coreStr = fam.coreCards.map((c) => c.name).join(" + ");
        const altStr = fam.interchangeableSlots
          .map((slot) => `(${slot.map((c) => c.name).join(" / ")})`)
          .join(" + ");
        const label = [coreStr, altStr].filter((s) => s.length > 0).join(" + ");
        lines.push(
          `| **${label}** | ${fam.routeCount} | ${formatOutletCategoryLabel(fam.outletCategory)} | ~${fam.manaThreshold} | ${(fam.turn7EngineProbability * 100).toFixed(1)}% | ${(fam.turn7WinProbability * 100).toFixed(1)}% | **${(fam.turn10WinProbability * 100).toFixed(1)}%** |`,
        );
      }
      lines.push("");
    }
  }

  const pushCollapsedSpellbookSteps = (steps: readonly string[]) => {
    if (steps.length === 0) return;
    lines.push("  <details><summary>Community Spellbook reference steps (unedited)</summary>");
    lines.push("");
    lines.push(
      "  > *Steps below are unedited community notes from Commander Spellbook for player reference; combo status, prerequisites, and turn probabilities above are evaluated independently.*",
    );
    lines.push("");
    for (const step of steps) lines.push(`  - ${step}`);
    lines.push("");
    lines.push("  </details>");
  };

  if (report.mechanismsAndCombos.confirmedCombos.length > 0) {
    lines.push(
      `### Confirmed Active Combos (${report.mechanismsAndCombos.confirmedCombos.length})`,
    );
    lines.push("");
    for (const combo of report.mechanismsAndCombos.confirmedCombos) {
      const title = combo.components.map((c) => c.name).join(" + ");
      const turnText =
        combo.earliestViableTurn !== null
          ? `Earliest T${combo.earliestViableTurn}${combo.typicalViableTurn ? ` / Typical T${combo.typicalViableTurn}` : ""}`
          : `T10 ${reportedPercent(combo.turn10JointProbability, 1)}`;
      const outletLabel = formatOutletCategoryLabel(combo.outletCategory);
      const bucketLabel =
        combo.prerequisiteBucket && combo.prerequisiteBucket !== "none"
          ? ` | **Prerequisite Class:** ${formatPrerequisiteBucketLabel(combo.prerequisiteBucket)}`
          : "";
      lines.push(`#### ${title}${combo.isTwoCardCombo ? " *(2-Card Combo)*" : ""}`);
      lines.push(
        `- **Status:** ${formatFeasibilityStatusLabel(combo.feasibilityStatus)} | **Output Type:** ${outletLabel}${bucketLabel} | ${turnText} | **T3:** ${reportedPercent(combo.turn3JointProbability, 1)} | **T5:** ${reportedPercent(combo.turn5JointProbability, 1)} | **T7:** ${reportedPercent(combo.turn7JointProbability, 1)} | **T10:** ${reportedPercent(combo.turn10JointProbability, 1)} | **Mana:** ${combo.manaNeededText ?? `~${combo.manaThreshold}`} | **Tutor-Assisted Slots:** ${combo.tutorAssistedSlots}/${combo.components.length}`,
      );
      if (combo.resolutionNote) lines.push(`- **Note:** ${combo.resolutionNote}`);
      if (combo.results.length > 0) lines.push(`- **Results:** ${combo.results.join(", ")}`);
      if (combo.sharedBottleneckCards.length > 0) {
        lines.push(
          `- **Shared Bottleneck Piece(s):** ${combo.sharedBottleneckCards.map((c) => c.name).join(", ")}`,
        );
      }
      if (combo.prerequisites.length > 0)
        lines.push(`- **Prerequisites:** ${combo.prerequisites.join(" ")}`);
      pushCollapsedSpellbookSteps(combo.steps);
      lines.push("");
    }
  }

  const lowProbExcluded = report.mechanismsAndCombos.infeasibleOrExcludedCombos.filter(
    (e) =>
      e.comboDisposition === "low-probability-in-window" ||
      e.exclusionReason === "low-probability-in-window" ||
      e.exclusionReason === "infeasible-in-feasibility",
  );
  const unresolvedExcluded = report.mechanismsAndCombos.infeasibleOrExcludedCombos.filter(
    (e) =>
      e.comboDisposition === "unresolved-condition" ||
      e.exclusionReason === "unresolved-condition" ||
      e.exclusionReason === "unresolved-outside-module3",
  );
  const rejectedExcluded = report.mechanismsAndCombos.infeasibleOrExcludedCombos.filter(
    (e) => e.comboDisposition === "rules-rejected" || e.exclusionReason === "rejected-in-review",
  );

  if (lowProbExcluded.length > 0) {
    lines.push(
      `### Rules-Verified Combos with Low Isolated Single-Route Probability (${lowProbExcluded.length})`,
    );
    lines.push("");
    lines.push(
      "> *The rules interaction for each route below is verified, but assembling that exact combination in isolation has low odds inside Turn 10. Overlapping pieces still contribute smoothly to the Whole-Deck Winning-Line Reachability table above.*",
    );
    lines.push("");
    for (const exc of lowProbExcluded) {
      const outletLabel = formatOutletCategoryLabel(exc.outletCategory);
      const t7 =
        exc.turn7JointProbability !== null
          ? `${(exc.turn7JointProbability * 100).toFixed(1)}%`
          : "n/a";
      const t10 =
        exc.turn10JointProbability !== null
          ? `${(exc.turn10JointProbability * 100).toFixed(1)}%`
          : "n/a";
      const manaText =
        exc.manaNeededText ?? (exc.manaThreshold !== undefined ? `~${exc.manaThreshold}` : "n/a");
      lines.push(
        `- **${exc.components.map((c) => c.name).join(" + ")}** — *${outletLabel}* | Mana: ${manaText} | Isolated T7: ${t7}, T10: ${t10}`,
      );
      if (exc.results && exc.results.length > 0)
        lines.push(`  - **Results:** ${exc.results.join(", ")}`);
      if (exc.prerequisites && exc.prerequisites.length > 0)
        lines.push(`  - **Prerequisites:** ${exc.prerequisites.join(" ")}`);
      if (exc.steps && exc.steps.length > 0) pushCollapsedSpellbookSteps(exc.steps);
    }
    lines.push("");
  }

  if (unresolvedExcluded.length > 0) {
    const hasIncompleteLoop = unresolvedExcluded.some(
      (e) =>
        e.prerequisiteBucket === "incomplete-loop-needs-in-deck-outlet" ||
        Boolean(e.resolutionNote && /incomplete mandatory loop/i.test(e.resolutionNote)),
    );
    const hasOpponentDep = unresolvedExcluded.some(
      (e) =>
        e.prerequisiteBucket === "external-opponent-dependent" ||
        (e.prerequisiteBucket !== "incomplete-loop-needs-in-deck-outlet" &&
          (!e.resolutionNote || !/incomplete mandatory loop/i.test(e.resolutionNote))),
    );
    const heading =
      hasIncompleteLoop && !hasOpponentDep
        ? `### Incomplete / Conditional Mandatory Loop Combos (${unresolvedExcluded.length} — Requires Additional In-Deck Outlet or Loop-Breaker)`
        : hasOpponentDep && !hasIncompleteLoop
          ? `### Unresolved External / Opponent-Dependent Combos (${unresolvedExcluded.length} — Not Counted as Unconditional Active Combos)`
          : `### Conditional / Unresolved Combos (${unresolvedExcluded.length} — Not Counted as Unconditional Active Combos)`;
    const intro =
      hasIncompleteLoop && !hasOpponentDep
        ? "> *These lines form a mandatory loop that ends the game in a draw unless paired with an additional in-deck win outlet or instant-speed loop-breaker. They are excluded from unconditional 2-card active combo counts and Bracket triggers.*"
        : "> *These lines require an opponent-controlled condition, an additional in-deck outlet/loop-breaker, or unverified prerequisites. They are excluded from unconditional active combo counts and Bracket triggers.*";
    lines.push(heading);
    lines.push("");
    lines.push(intro);
    lines.push("");
    for (const exc of unresolvedExcluded) {
      const outletLabel = formatOutletCategoryLabel(exc.outletCategory);
      const manaText =
        exc.manaNeededText ?? (exc.manaThreshold !== undefined ? `~${exc.manaThreshold}` : "n/a");
      const isIncomplete =
        exc.prerequisiteBucket === "incomplete-loop-needs-in-deck-outlet" ||
        Boolean(exc.resolutionNote && /incomplete mandatory loop/i.test(exc.resolutionNote));
      const condTurn =
        exc.earliestViableTurn !== null && exc.earliestViableTurn !== undefined
          ? `conditional earliest T${exc.earliestViableTurn}${exc.typicalViableTurn ? ` / typical T${exc.typicalViableTurn}` : ""}`
          : exc.turn10JointProbability !== null
            ? `conditional T10 ${(exc.turn10JointProbability * 100).toFixed(1)}%`
            : "unverified";
      const condPrefix = isIncomplete
        ? "If paired with an in-deck outlet/breaker"
        : "If external condition holds";
      lines.push(
        `- **${exc.components.map((c) => c.name).join(" + ")}**${exc.isTwoCardCombo ? " *(Conditional 2-Card)*" : ""} — *${outletLabel}* | Mana: ${manaText} | ${condPrefix}: ${condTurn}`,
      );
      if (exc.prerequisiteBucket && exc.prerequisiteBucket !== "none") {
        lines.push(
          `  - **Prerequisite Class:** ${formatPrerequisiteBucketLabel(exc.prerequisiteBucket)}`,
        );
      }
      if (exc.resolutionNote) {
        lines.push(`  - **Classification:** ${exc.resolutionNote}`);
      }
      if (exc.unresolvedGaps && exc.unresolvedGaps.length > 0) {
        lines.push(`  - **Required Condition(s):** ${exc.unresolvedGaps.join(" ")}`);
      } else if (!exc.resolutionNote) {
        lines.push(`  - **Reason:** ${exc.detail}`);
      }
      if (exc.results && exc.results.length > 0)
        lines.push(`  - **Results (if condition holds):** ${exc.results.join(", ")}`);
      if (exc.steps && exc.steps.length > 0) pushCollapsedSpellbookSteps(exc.steps);
    }
    lines.push("");
  }

  if (rejectedExcluded.length > 0) {
    lines.push(`### Excluded Candidate Combos (${rejectedExcluded.length})`);
    lines.push("");
    for (const exc of rejectedExcluded) {
      lines.push(`- **${exc.components.map((c) => c.name).join(" + ")}** — ${exc.detail}`);
    }
    lines.push("");
  }

  if (report.mechanismsAndCombos.unverifiedCandidateLoops.length > 0) {
    lines.push(
      `### Unverified Candidate Loops (${report.mechanismsAndCombos.unverifiedCandidateLoops.length} — Not Counted as Active Combos)`,
    );
    lines.push("");
    for (const loop of report.mechanismsAndCombos.unverifiedCandidateLoops) {
      lines.push(
        `- **${loop.cards.map((c) => c.name).join(" ↔ ")}** (${loop.families.map(formatFamilyLabel).join(" → ")}): ${loop.reason}`,
      );
    }
    lines.push("");
  }

  if (
    report.mechanismsAndCombos.synergyAnchors &&
    report.mechanismsAndCombos.synergyAnchors.length > 0
  ) {
    lines.push(
      `### Core Synergy Anchors (Top ${report.mechanismsAndCombos.synergyAnchors.length})`,
    );
    lines.push("");
    lines.push(
      "| Anchor Card | Structural Role | Active Connections | Weighted Support Copies | Primary Patterns |",
    );
    lines.push("|---|---|---:|---:|---|");
    for (const anchor of report.mechanismsAndCombos.synergyAnchors) {
      lines.push(
        `| **${anchor.card.name}** | ${formatAnchorRoleLabel(anchor.anchorRole)} | ${anchor.activeEdgeCount} | ${anchor.weightedSupportCopies} | ${anchor.topFamilies.map(formatFamilyLabel).join(", ") || "-"} |`,
      );
    }
    lines.push("");
  }

  if (report.mechanismsAndCombos.synergyThemes.length > 0) {
    lines.push(`### Core Synergy Hubs (Top ${report.mechanismsAndCombos.synergyThemes.length})`);
    lines.push("");
    lines.push(
      "| Hub Card | Synergy Pattern | Active Supports | Combo Overlap | Sample Enablers / Payoffs |",
    );
    lines.push("|---|---|---:|---:|---|");
    for (const theme of report.mechanismsAndCombos.synergyThemes) {
      const sample = theme.sampleMembers.map((m) => m.name).join(", ");
      lines.push(
        `| **${theme.target.name}** | ${formatMechanismEventLabel(theme.family, theme.event)} | ${theme.activeSupportCount} | ${theme.absorbedIntoComboCount} | ${sample || "-"} |`,
      );
    }
    lines.push("");
  }

  if (report.mechanismsAndCombos.topSynergyChains.length > 0) {
    lines.push(
      `### Featured Multi-Hop Synergy Chains (Top ${report.mechanismsAndCombos.topSynergyChains.length})`,
    );
    lines.push("");
    for (const ch of report.mechanismsAndCombos.topSynergyChains) {
      lines.push(
        `- ${ch.cards.map((c) => c.name).join(" → ")} *(${ch.families.map(formatFamilyLabel).join(" → ")})*`,
      );
    }
    lines.push("");
  }

  if (report.mechanismsAndCombos.antiSynergyHighlights.length > 0) {
    lines.push(
      `### Self-Conflict / Anti-Synergy Exposure (${report.mechanismsAndCombos.antiSynergyHighlights.length} Cluster(s))`,
    );
    lines.push("");
    for (const anti of report.mechanismsAndCombos.antiSynergyHighlights) {
      const src = anti.source ? `**${anti.source.name}**` : "**Shared Graveyard Consumers**";
      const remaining = Math.max(0, anti.affectedCardCount - anti.sampleAffectedCards.length);
      const moreSuffix = remaining > 0 ? `, +${remaining} more` : "";
      lines.push(
        `- ${src} (${formatFamilyLabel(anti.family)}, ${formatVerdictLabel(anti.verdict)}, ${anti.relationCount} interaction(s) across ${anti.affectedCardCount} cards): ${anti.sampleAffectedCards.map((c) => c.name).join(", ")}${moreSuffix}`,
      );
    }
    lines.push("");
  }

  // 7. Matchup Vulnerabilities, Structural Diagnostics & Goal-Conditioned Tuning Focus
  lines.push("## 7. Matchup Vulnerabilities, Structural Diagnostics & Tuning Focus");
  lines.push("");
  const vuln = report.vulnerabilityProfile;
  const humanizedVulnSummary = vuln.overallExposureSummary.replace(
    /Missing interaction axes:\s*([^.]+)\./,
    (_, list: string) =>
      `Missing interaction axes: ${list
        .split(",")
        .map((s) => formatSubRoleLabel(s.trim()))
        .join(", ")}.`,
  );
  lines.push(`> ${humanizedVulnSummary}`);
  lines.push("");
  lines.push("| Matchup / Hate Axis | Exposure | Structural Rationale | Key Exposed Cards |");
  lines.push("|---|---|---|---|");
  for (const ax of vuln.hateAxes) {
    const sample =
      ax.keyExposedCards
        .slice(0, 5)
        .map((c) => c.name)
        .join(", ") || "-";
    lines.push(`| **${ax.label}** | **${ax.rating}** | ${ax.rationale} | ${sample} |`);
  }
  lines.push("");
  if (vuln.missingInteractionAxes.length > 0) {
    lines.push(
      `- **Missing Interaction Axes:** ${vuln.missingInteractionAxes.map(formatSubRoleLabel).join(", ")}`,
    );
    lines.push("");
  }

  lines.push("### Structural Diagnostics");
  lines.push("");
  if (report.diagnostics.length > 0) {
    for (const diag of report.diagnostics) {
      const remainingDiag = Math.max(0, diag.affectedCards.length - 6);
      const diagMore = remainingDiag > 0 ? `, +${remainingDiag} more` : "";
      const affected =
        diag.affectedCards.length > 0
          ? ` *(Affected: ${diag.affectedCards
              .slice(0, 6)
              .map((c) => c.name)
              .join(", ")}${diagMore})*`
          : "";
      lines.push(
        `- **[${diag.severity.toUpperCase()}] ${diag.title}**: ${diag.summary}${affected}`,
      );
    }
    lines.push("");
  } else {
    lines.push("- No structural bottlenecks or conflicts flagged.");
    lines.push("");
  }

  if (report.tuningHighlights.length > 0) {
    lines.push("### Actionable Tuning Takeaways (Goal-Conditioned)");
    lines.push("");
    for (const th of report.tuningHighlights) {
      lines.push(`- **[${formatGoalLabel(th.goal)}] ${th.title}:** ${th.detail}`);
    }
    lines.push("");
  }

  // 8. Full Player-Safe Card Directory (Strict Zero-Leak — Structural Roles, Castability & Synergy Only)
  lines.push("## 8. Full Deck Analytical Directory (Player-Safe)");
  lines.push("");
  const planAnchorOracles = new Set<string>();
  for (const path of report.gamePlan.paths) {
    for (const ref of path.keySlots) planAnchorOracles.add(ref.oracleId);
    for (const ref of path.evidenceCards) planAnchorOracles.add(ref.oracleId);
  }
  const verifiedComboOracles = new Set<string>();
  for (const fam of report.mechanismsAndCombos.deckWinLineReachability?.families ?? []) {
    for (const ref of fam.coreCards) verifiedComboOracles.add(ref.oracleId);
    for (const slot of fam.interchangeableSlots) {
      for (const ref of slot) verifiedComboOracles.add(ref.oracleId);
    }
  }
  const anchorOracleIds = new Set(
    (report.mechanismsAndCombos.synergyAnchors ?? []).map((a) => a.card.oracleId),
  );
  const protectedCoreTags = new Set([
    "Commander",
    "Game Changer",
    "2-Card Combo",
    "Theme Multiplier",
    "Core Synergy Anchor",
    "Core Multi-Copy Engine",
    "Win Closer",
    "Core Synergy Hub",
    "Fast Mana",
    "Flexible Tutor",
    "Repeatable Draw",
  ]);
  const keyPillars = [...report.cardDirectory]
    .filter((c) => !c.isLand)
    .sort(
      (a, b) =>
        b.confirmedComboCount * 20 +
          b.synergyConnectionCount +
          b.roles.length * 8 +
          (planAnchorOracles.has(b.card.oracleId) ? 10 : 0) +
          (anchorOracleIds.has(b.card.oracleId) ? 18 : 0) -
          (a.confirmedComboCount * 20 +
            a.synergyConnectionCount +
            a.roles.length * 8 +
            (planAnchorOracles.has(a.card.oracleId) ? 10 : 0) +
            (anchorOracleIds.has(a.card.oracleId) ? 18 : 0)) ||
        a.card.name.localeCompare(b.card.name),
    )
    .slice(0, 8);
  const flexSlots = report.cardDirectory
    .filter(
      (c) =>
        c.zone === "main" &&
        !c.isLand &&
        c.quantity < 4 &&
        !planAnchorOracles.has(c.card.oracleId) &&
        !verifiedComboOracles.has(c.card.oracleId) &&
        !anchorOracleIds.has(c.card.oracleId) &&
        !c.categoryTags.some((tag) => protectedCoreTags.has(tag)) &&
        c.roles.length === 0 &&
        c.confirmedComboCount === 0 &&
        c.synergyConnectionCount <= 2,
    )
    .sort((a, b) => b.manaValue - a.manaValue || a.card.name.localeCompare(b.card.name))
    .slice(0, 8);
  if (keyPillars.length > 0) {
    lines.push(
      `- **Key Structural Pillars:** ${keyPillars.map((c) => `${c.card.name} (${c.categoryTags.slice(0, 2).join("/") || c.roles.map(formatRoleLabel).join("/") || "Synergy"})`).join(", ")}`,
    );
  }
  if (flexSlots.length > 0) {
    lines.push(
      `- **Potential Flex / Trim Slots (No Core Role, No Combo, Low Synergy):** ${flexSlots.map((c) => `${c.card.name} (MV ${c.manaValue})`).join(", ")}`,
    );
  }
  lines.push("");
  lines.push(
    `<details><summary>Expand Full ${report.deckOverview.totalCards}-Card Analytical Table (${report.cardDirectory.length} Unique Cards — Zone, Qty, Cost, MV, Roles, Tags, On-Curve %, Synergies)</summary>`,
  );
  lines.push("");
  lines.push("| Card | Zone | Qty | Cost | MV | Roles | Bracket / Tags | On-Curve | Synergies |");
  lines.push("|---|---|---:|---|---:|---|---|---:|---:|");
  for (const row of report.cardDirectory) {
    const roleText =
      row.roles.length > 0
        ? row.roles
            .map((r) =>
              r === "interaction" && row.interactionSubRoles.length > 0
                ? `Interaction (${row.interactionSubRoles.map(formatSubRoleLabel).join(" / ")})`
                : formatRoleLabel(r),
            )
            .join(", ")
        : "-";
    const tagText = row.categoryTags.join(", ") || "-";
    const castText =
      row.onCurveCastability !== null
        ? row.situationalCostNote
          ? `${(row.onCurveCastability * 100).toFixed(0)}% *(Situational)*`
          : `${(row.onCurveCastability * 100).toFixed(0)}%`
        : "-";
    lines.push(
      `| ${row.card.name} | ${row.zone === "command" ? "Command" : "Main"} | ${row.quantity} | \`${row.manaCost ?? "-"}\` | ${row.manaValue} | ${roleText} | ${tagText} | ${castText} | ${row.synergyConnectionCount} |`,
    );
  }
  lines.push("");
  lines.push("</details>");
  lines.push("");

  if (
    report.optionalNarrative.mode === "grounded-narrative" &&
    report.optionalNarrative.executiveSummary
  ) {
    lines.push("## 9. Narrative Commentary");
    lines.push("");
    lines.push(report.optionalNarrative.executiveSummary);
    lines.push("");
    for (const note of report.optionalNarrative.playPatternNotes) {
      lines.push(`- ${note}`);
    }
    lines.push("");
  }

  lines.push("## Notes & Analytical Limitations");
  lines.push("");
  lines.push(
    "- Heuristic power and evidence confidence are uncalibrated; editing cards requires re-running analysis.",
  );
  const playerSafeLimitationNotes = report.limitations.notes
    .map(sanitizePlayerProse)
    .filter((note) => !/\b\d+\s+review\s+item\(s\)\s+remained\s+unresolved\b/i.test(note));
  for (const note of [...new Set(playerSafeLimitationNotes)]) {
    lines.push(`- ${note}`);
  }
  lines.push("");

  return lines.join("\n");
}
