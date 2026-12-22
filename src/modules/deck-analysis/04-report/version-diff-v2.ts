import {
  assistantAnalysisPackSchema,
  deckVersionDiffV2Schema,
  playerAnalysisReportV2Schema,
  type AssistantAnalysisPack,
  type DeckVersionDiffV2,
  type PlayerAnalysisReportV2,
} from "./contracts";

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export type VersionComparisonInput = {
  report: PlayerAnalysisReportV2;
  assistantPack: AssistantAnalysisPack;
};

/**
 * Compare two successful Module 4 runs across versions of the user's own deck
 * (card changes, 6-dimension power deltas, Bracket shifts, confirmed combos, and diagnostic diffs).
 */
export function compareReportsV2(rawInput: {
  before: VersionComparisonInput;
  after: VersionComparisonInput;
}): DeckVersionDiffV2 {
  const beforeReport = playerAnalysisReportV2Schema.parse(rawInput.before.report);
  const afterReport = playerAnalysisReportV2Schema.parse(rawInput.after.report);
  const beforePack = assistantAnalysisPackSchema.parse(rawInput.before.assistantPack);
  const afterPack = assistantAnalysisPackSchema.parse(rawInput.after.assistantPack);

  if (beforeReport.deckOverview.snapshotHash !== beforePack.unlockGuard.snapshotHash) {
    throw new Error("compareReportsV2 before report and assistantPack snapshotHash mismatch.");
  }
  if (afterReport.deckOverview.snapshotHash !== afterPack.unlockGuard.snapshotHash) {
    throw new Error("compareReportsV2 after report and assistantPack snapshotHash mismatch.");
  }
  if (beforeReport.deckOverview.snapshotHash === afterReport.deckOverview.snapshotHash) {
    throw new Error("compareReportsV2 requires two distinct deck snapshots.");
  }

  const beforeCmdIds = beforeReport.deckOverview.commanders
    .map((c) => c.oracleId)
    .sort()
    .join("|");
  const afterCmdIds = afterReport.deckOverview.commanders
    .map((c) => c.oracleId)
    .sort()
    .join("|");
  const commanderChanged = beforeCmdIds !== afterCmdIds;

  const beforeCards = new Map<string, { oracleId: string; name: string; quantity: number }>();
  for (const c of beforePack.deckRoster) {
    const prev = beforeCards.get(c.oracleId);
    beforeCards.set(c.oracleId, {
      oracleId: c.oracleId,
      name: c.name,
      quantity: (prev?.quantity ?? 0) + c.quantity,
    });
  }
  const afterCards = new Map<string, { oracleId: string; name: string; quantity: number }>();
  for (const c of afterPack.deckRoster) {
    const prev = afterCards.get(c.oracleId);
    afterCards.set(c.oracleId, {
      oracleId: c.oracleId,
      name: c.name,
      quantity: (prev?.quantity ?? 0) + c.quantity,
    });
  }

  const added = [...afterCards.values()]
    .filter((c) => !beforeCards.has(c.oracleId))
    .sort((a, b) => a.name.localeCompare(b.name) || a.oracleId.localeCompare(b.oracleId));
  const removed = [...beforeCards.values()]
    .filter((c) => !afterCards.has(c.oracleId))
    .sort((a, b) => a.name.localeCompare(b.name) || a.oracleId.localeCompare(b.oracleId));
  const quantityChanged = [...afterCards.values()]
    .flatMap((c) => {
      const prev = beforeCards.get(c.oracleId);
      return prev && prev.quantity !== c.quantity
        ? [{ oracleId: c.oracleId, name: c.name, before: prev.quantity, after: c.quantity }]
        : [];
    })
    .sort((a, b) => a.name.localeCompare(b.name) || a.oracleId.localeCompare(b.oracleId));

  const bp = beforeReport.assessments.power;
  const ap = afterReport.assessments.power;
  const bb = beforeReport.assessments.bracket;
  const ab = afterReport.assessments.bracket;
  const bc = beforeReport.assessments.confidence;
  const ac = afterReport.assessments.confidence;

  const beforeCombos = new Set(beforeReport.evidenceIndex.confirmedComboRouteIds);
  const afterCombos = new Set(afterReport.evidenceIndex.confirmedComboRouteIds);
  const addedConfirmedComboRouteIds = [...afterCombos].filter((id) => !beforeCombos.has(id)).sort();
  const removedConfirmedComboRouteIds = [...beforeCombos]
    .filter((id) => !afterCombos.has(id))
    .sort();

  const beforeDiags = new Set(beforeReport.diagnostics.map((d) => d.title));
  const afterDiags = new Set(afterReport.diagnostics.map((d) => d.title));
  const resolvedDiagnosticTitles = [...beforeDiags].filter((t) => !afterDiags.has(t)).sort();
  const introducedDiagnosticTitles = [...afterDiags].filter((t) => !beforeDiags.has(t)).sort();

  return deckVersionDiffV2Schema.parse({
    schemaVersion: "DeckVersionDiffV2@1",
    beforeSnapshotId: beforeReport.deckOverview.snapshotId,
    afterSnapshotId: afterReport.deckOverview.snapshotId,
    beforeSnapshotHash: beforeReport.deckOverview.snapshotHash,
    afterSnapshotHash: afterReport.deckOverview.snapshotHash,
    commanderChanged,
    cards: { added, removed, quantityChanged },
    assessments: {
      powerPointBefore: bp.pointEstimate,
      powerPointAfter: ap.pointEstimate,
      powerPointDelta: round2(ap.pointEstimate - bp.pointEstimate),
      dimensionDeltas: {
        speed: round2(ap.dimensions.speed - bp.dimensions.speed),
        consistency: round2(ap.dimensions.consistency - bp.dimensions.consistency),
        interaction: round2(ap.dimensions.interaction - bp.dimensions.interaction),
        resilience: round2(ap.dimensions.resilience - bp.dimensions.resilience),
        winConditionQuality: round2(
          ap.dimensions.winConditionQuality - bp.dimensions.winConditionQuality,
        ),
        resourcePressure: round2(ap.dimensions.resourcePressure - bp.dimensions.resourcePressure),
      },
      bracketFloorBefore: bb.floorBracket,
      bracketFloorAfter: ab.floorBracket,
      bracketRecommendedBefore: bb.recommendedBracket,
      bracketRecommendedAfter: ab.recommendedBracket,
      confidenceLevelBefore: bc.level,
      confidenceLevelAfter: ac.level,
      confidenceScoreDelta: round4(ac.score - bc.score),
    },
    mechanisms: {
      addedConfirmedComboRouteIds,
      removedConfirmedComboRouteIds,
      resolvedDiagnosticTitles,
      introducedDiagnosticTitles,
    },
  });
}
