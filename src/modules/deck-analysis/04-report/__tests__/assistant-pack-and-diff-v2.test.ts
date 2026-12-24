import { describe, expect, it } from "vitest";
import type { SnapshotCard } from "@/lib/workflow/contracts";
import { extractCardFactsV2 } from "@/modules/data-foundation/card-facts-v2";
import { isUtilityAlwaysTappedLandCard } from "../../01-basic-analysis/mana-v2";
import { runReviewEvaluationWorkflowV2 } from "../../03-review-and-evaluation";
import { isFreeAlternativeCostCard } from "../../03-review-and-evaluation/evaluation/feature-aggregate-v2";
import {
  buildValidReviewPackage,
  createModule3Fixture,
} from "../../03-review-and-evaluation/__tests__/test-fixtures";
import {
  REPORT_POLICY_V2,
  buildAssistantAnalysisPackV2,
  compareReportsV2,
  composePlayerReportV2,
  verifyAssistantPackUnlock,
} from "../index";

describe("Module 4: P-52@1.0.0 AssistantAnalysisPack, snapshot unlock guard, and DeckVersionDiffV2", () => {
  it("builds a complete player-safe AssistantAnalysisPack retaining mechanisms, excluded diagnostics, goal levers, and strict snapshot unlock", async () => {
    const { basic, advanced } = createModule3Fixture({
      includeCombo: true,
      includeGameChanger: true,
      includeAntiSynergy: true,
      includeCardScores: true,
    });
    const reviewPackage = buildValidReviewPackage(basic, advanced);
    const { handoff: m3 } = await runReviewEvaluationWorkflowV2({ basic, advanced, reviewPackage });

    const pack = buildAssistantAnalysisPackV2({
      basic,
      advanced,
      reviewHandoff: m3,
      policy: REPORT_POLICY_V2,
    });

    expect(pack.visibility).toBe("player-safe");
    expect(pack.deckRoster.length).toBeGreaterThan(0);
    expect(pack.retainedMechanisms.synergyGroups.length).toBeGreaterThan(0);
    expect(pack.goalActionCatalog.lowerBracketOrPower.length).toBeGreaterThan(0);
    expect(pack.goalActionCatalog.preserveTheme.length).toBeGreaterThan(0);
    expect(pack.assistantConstraints.forbidInternalScoreReferences).toBe(true);
    expect(pack.assistantConstraints.modificationsRequireReanalysis).toBe(true);

    // Unlock succeeds strictly on exact matching snapshotHash and fails on any edited/stale snapshot.
    expect(verifyAssistantPackUnlock(pack, basic.snapshot.contentHash)).toEqual({ unlocked: true });
    expect(verifyAssistantPackUnlock(pack, "a".repeat(64))).toEqual({
      unlocked: false,
      reason: "snapshot-mismatch",
    });
  });

  it("compares two distinct self-deck versions cleanly via compareReportsV2 and rejects identical snapshots", async () => {
    const beforeFx = createModule3Fixture({
      includeCombo: false,
      includeGameChanger: false,
      includeCardScores: false,
    });
    const afterFx = createModule3Fixture({
      includeCombo: true,
      includeGameChanger: true,
      includeCardScores: false,
    });
    // Ensure distinct snapshot hashes simulating an edited version of the same commander deck.
    const nextHash = "9".repeat(64);
    afterFx.basic.snapshot.snapshotId = `snapshot:${nextHash}`;
    afterFx.basic.snapshot.contentHash = nextHash;
    afterFx.advanced.snapshotHash = nextHash;
    afterFx.advanced.knownCombos.retrieval.deckSnapshotHash = nextHash;
    const { createWorkflowContentHash } = await import("@/lib/workflow/content-hash");
    afterFx.advanced.basicHandoffHash = createWorkflowContentHash(afterFx.basic);

    const m3Before = (
      await runReviewEvaluationWorkflowV2({
        basic: beforeFx.basic,
        advanced: beforeFx.advanced,
        reviewPackage: buildValidReviewPackage(beforeFx.basic, beforeFx.advanced),
      })
    ).handoff;
    const m3After = (
      await runReviewEvaluationWorkflowV2({
        basic: afterFx.basic,
        advanced: afterFx.advanced,
        reviewPackage: buildValidReviewPackage(afterFx.basic, afterFx.advanced),
      })
    ).handoff;

    const before = {
      report: composePlayerReportV2({
        basic: beforeFx.basic,
        advanced: beforeFx.advanced,
        reviewHandoff: m3Before,
        policy: REPORT_POLICY_V2,
      }),
      assistantPack: buildAssistantAnalysisPackV2({
        basic: beforeFx.basic,
        advanced: beforeFx.advanced,
        reviewHandoff: m3Before,
        policy: REPORT_POLICY_V2,
      }),
    };
    const after = {
      report: composePlayerReportV2({
        basic: afterFx.basic,
        advanced: afterFx.advanced,
        reviewHandoff: m3After,
        policy: REPORT_POLICY_V2,
      }),
      assistantPack: buildAssistantAnalysisPackV2({
        basic: afterFx.basic,
        advanced: afterFx.advanced,
        reviewHandoff: m3After,
        policy: REPORT_POLICY_V2,
      }),
    };

    const diff = compareReportsV2({ before, after });
    expect(diff.commanderChanged).toBe(false);
    expect(diff.assessments.powerPointDelta).toBeGreaterThan(0);
    expect(diff.assessments.bracketFloorAfter).toBeGreaterThan(diff.assessments.bracketFloorBefore);
    expect(diff.mechanisms.addedConfirmedComboRouteIds.length).toBeGreaterThanOrEqual(0);

    // Same snapshot must be rejected.
    expect(() => compareReportsV2({ before, after: before })).toThrow(
      /two distinct deck snapshots/i,
    );
  });

  it("classifies utility always-tapped lands, pay-life/0-mana cycling alt-costs, synergy specificity, and empty state-eval diagnostics cleanly", async () => {
    const makeLand = (overrides: Partial<SnapshotCard>): SnapshotCard => ({
      oracleId: "00000000-0000-4000-8000-000000000701",
      name: "Synthetic Surveil Land",
      zone: "main",
      quantity: 1,
      manaValue: 0,
      manaCost: null,
      typeLine: "Land — Island Swamp",
      oracleText: "({T}: Add {U} or {B}.)\nThis land enters tapped.\nWhen this land enters, surveil 1.",
      power: null,
      toughness: null,
      loyalty: null,
      colors: [],
      colorIdentity: ["U", "B"],
      producedMana: ["U", "B"],
      keywords: [],
      layout: "normal",
      legalities: { commander: "legal" },
      faceData: [
        {
          name: "Synthetic Surveil Land",
          manaCost: null,
          typeLine: "Land — Island Swamp",
          oracleText:
            "({T}: Add {U} or {B}.)\nThis land enters tapped.\nWhen this land enters, surveil 1.",
          colors: [],
          power: null,
          toughness: null,
          loyalty: null,
        },
      ],
      ...overrides,
    });

    // 1. Utility always-tapped land classifier
    expect(isUtilityAlwaysTappedLandCard(makeLand({}))).toBe(true);
    expect(
      isUtilityAlwaysTappedLandCard(
        makeLand({
          name: "Synthetic Graveyard Bog",
          typeLine: "Land",
          oracleText:
            "This land enters tapped.\nWhen this land enters, exile target player's graveyard.\n{T}: Add {B}.",
          faceData: [
            {
              name: "Synthetic Graveyard Bog",
              manaCost: null,
              typeLine: "Land",
              oracleText:
                "This land enters tapped.\nWhen this land enters, exile target player's graveyard.\n{T}: Add {B}.",
              colors: [],
              power: null,
              toughness: null,
              loyalty: null,
            },
          ],
        }),
      ),
    ).toBe(true);
    expect(
      isUtilityAlwaysTappedLandCard(
        makeLand({
          name: "Synthetic Vanilla Guildgate",
          typeLine: "Land — Gate",
          oracleText: "This land enters tapped.\n{T}: Add {U} or {B}.",
          faceData: [
            {
              name: "Synthetic Vanilla Guildgate",
              manaCost: null,
              typeLine: "Land — Gate",
              oracleText: "This land enters tapped.\n{T}: Add {U} or {B}.",
              colors: [],
              power: null,
              toughness: null,
              loyalty: null,
            },
          ],
        }),
      ),
    ).toBe(false);

    // 2. Pay-life / {0} Cycling free alternative-cost classifier
    expect(
      isFreeAlternativeCostCard({
        manaValue: 5,
        faces: [
          {
            manaCost: "{3}{B}{B}",
            oracleText: "Swampwalk\nCycling—Pay 2 life.",
          },
        ],
      }),
    ).toBe(true);
    expect(
      isFreeAlternativeCostCard({
        manaValue: 4,
        faces: [
          {
            manaCost: "{3}{U}",
            oracleText: "Flying\nCycling {0}",
          },
        ],
      }),
    ).toBe(true);
    expect(
      isFreeAlternativeCostCard({
        manaValue: 4,
        faces: [
          {
            manaCost: "{3}{U}",
            oracleText: "Flying\nCycling {2}",
          },
        ],
      }),
    ).toBe(false);

    // 3 & 4. End-to-end M4 report + AssistantAnalysisPack deterministic behavior
    const { basic, advanced } = createModule3Fixture({
      includeCombo: false,
      includeGameChanger: false,
      includeAntiSynergy: false,
      includeCardScores: false,
    });
    const reviewPackage = buildValidReviewPackage(basic, advanced);
    const { handoff: m3 } = await runReviewEvaluationWorkflowV2({ basic, advanced, reviewPackage });

    // Convert existing tappedDual in place into a utility Surveil land and add 2 more Surveil lands
    // so all 3 always-tapped lands are utility lands for P-51 / P-52 composition.
    const surveilIds = [
      "00000000-0000-4000-8000-000000000711",
      "00000000-0000-4000-8000-000000000712",
    ];
    const cyclerId = "00000000-0000-4000-8000-000000000720";

    const tappedDualCard = basic.snapshot.mainboard.find(
      (c) => c.oracleId === "00000000-0000-4000-8000-000000000092",
    );
    if (tappedDualCard) {
      tappedDualCard.quantity = 1;
      tappedDualCard.oracleText =
        "({T}: Add {B} or {G}.)\nThis land enters tapped.\nWhen this land enters, surveil 1.";
      if (tappedDualCard.faceData[0]) {
        tappedDualCard.faceData[0].oracleText = tappedDualCard.oracleText;
      }
    }

    for (let i = 0; i < surveilIds.length; i += 1) {
      const oid = surveilIds[i];
      const name = `Synthetic Surveil Dual ${i + 1}`;
      basic.snapshot.mainboard.push(
        makeLand({
          oracleId: oid,
          name,
          faceData: [
            {
              name,
              manaCost: null,
              typeLine: "Land — Swamp Forest",
              oracleText:
                "({T}: Add {B} or {G}.)\nThis land enters tapped.\nWhen this land enters, surveil 1.",
              colors: [],
              power: null,
              toughness: null,
              loyalty: null,
            },
          ],
          typeLine: "Land — Swamp Forest",
          oracleText:
            "({T}: Add {B} or {G}.)\nThis land enters tapped.\nWhen this land enters, surveil 1.",
          colorIdentity: ["B", "G"],
          producedMana: ["B", "G"],
        }),
      );
    }

    basic.snapshot.mainboard.push({
      oracleId: cyclerId,
      name: "Synthetic Pay-Life Cycler",
      zone: "main",
      quantity: 1,
      manaValue: 5,
      manaCost: "{3}{B}{B}",
      typeLine: "Creature — Wraith",
      oracleText: "Swampwalk\nCycling—Pay 2 life.",
      power: "3",
      toughness: "4",
      loyalty: null,
      colors: ["B"],
      colorIdentity: ["B"],
      producedMana: [],
      keywords: ["Cycling"],
      layout: "normal",
      legalities: { commander: "legal" },
      faceData: [
        {
          name: "Synthetic Pay-Life Cycler",
          manaCost: "{3}{B}{B}",
          typeLine: "Creature — Wraith",
          oracleText: "Swampwalk\nCycling—Pay 2 life.",
          colors: ["B"],
          power: "3",
          toughness: "4",
          loyalty: null,
        },
      ],
    });
    const sampleManaCard = basic.manaAnalysis.cards[0];
    basic.manaAnalysis.cards.push({
      ...sampleManaCard,
      oracleId: cyclerId,
      name: "Synthetic Pay-Life Cycler",
      zone: "main",
      quantity: 1,
      isMdfcSpellAndLand: false,
      targetTurn: 5,
      landOnlyOnCurve: 0.4,
      tappedAdjustedOnCurve: 0.35,
      producerAwareOnCurve: 0.45,
    });

    // Inject 18 filler creatures for a synthetic deck-wide (>16) synergy group.
    const existingGroup = advanced.mechanisms.equivalenceGroups[0];
    const fillerIds = Array.from({ length: 18 }, (_, i) => {
      const oid = `00000000-0000-4000-8000-0000000008${String(i).padStart(2, "0")}`;
      basic.snapshot.mainboard.push({
        oracleId: oid,
        name: `Synthetic Filler Creature ${i + 1}`,
        zone: "main",
        quantity: 1,
        manaValue: 2,
        manaCost: "{1}{G}",
        typeLine: "Creature — Elf",
        oracleText: "",
        power: "2",
        toughness: "2",
        loyalty: null,
        colors: ["G"],
        colorIdentity: ["G"],
        producedMana: [],
        keywords: [],
        layout: "normal",
        legalities: { commander: "legal" },
        faceData: [
          {
            name: `Synthetic Filler Creature ${i + 1}`,
            manaCost: "{1}{G}",
            typeLine: "Creature — Elf",
            oracleText: "",
            colors: ["G"],
            power: "2",
            toughness: "2",
            loyalty: null,
          },
        ],
      });
      return oid;
    });

    basic.cardFacts = extractCardFactsV2(basic.snapshot, "1.2.0");

    const wideEquivalenceKey = "b".repeat(64);
    if (existingGroup && m3.internal.featureVector.attribution.synergyGroupCredits[0]) {
      advanced.mechanisms.equivalenceGroups.push({
        ...existingGroup,
        equivalenceKey: wideEquivalenceKey,
        memberOracleIds: fillerIds,
      });
      m3.internal.featureVector.attribution.synergyGroupCredits.push({
        ...m3.internal.featureVector.attribution.synergyGroupCredits[0],
        equivalenceKey: wideEquivalenceKey,
        activeRelations: 18,
      });
    }

    // Inject an empty internal-state placeholder diagnostic into jointFeasibility diagnostics.
    m3.internal.jointFeasibility.diagnostics.push({
      schemaVersion: "StructuralDiagnostic@1",
      diagnosticId: "diag:synthetic-empty-state-eval",
      severity: "info",
      category: "role-adequacy",
      title: "Additional role modes require state evaluation",
      summary: "Synthetic placeholder requiring runtime state evaluation.",
      affectedOracleIds: [],
      evidencePointers: ["synthetic:state-eval"],
    });

    const report = composePlayerReportV2({
      basic,
      advanced,
      reviewHandoff: m3,
      policy: REPORT_POLICY_V2,
    });
    const pack = buildAssistantAnalysisPackV2({
      basic,
      advanced,
      reviewHandoff: m3,
      policy: REPORT_POLICY_V2,
    });

    // Utility tapped lands should NOT trigger vanilla "Trim ... non-utility always-tapped lands"
    expect(
      report.tuningHighlights.some((h) => /non-utility always-tapped lands/i.test(h.title)),
    ).toBe(false);
    expect(
      report.tuningHighlights.some(
        (h) => h.goal === "preserve-theme" && /functional tapped utility lands/i.test(h.title),
      ),
    ).toBe(true);
    expect(
      pack.goalActionCatalog.structuralSwapCandidates.find(
        (t) => t.targetId === "goal:swap:always-tapped-lands",
      ),
    ).toBeUndefined();

    // Pay-life cycler should be in freeAlternativeCostSpells, excluded from castabilityBottlenecks and off-plan high-MV cuts.
    expect(
      report.manaBaseAnalysis.freeAlternativeCostSpells.some((c) => c.oracleId === cyclerId),
    ).toBe(true);
    expect(
      report.manaBaseAnalysis.castabilityBottlenecks.some((b) => b.card.oracleId === cyclerId),
    ).toBe(false);
    const offPlanTarget = pack.goalActionCatalog.structuralSwapCandidates.find(
      (t) => t.targetId === "goal:swap:off-plan-high-mv",
    );
    expect(offPlanTarget?.cards.some((c) => c.oracleId === cyclerId) ?? false).toBe(false);

    // Synergy group specificity
    const wideGroup = pack.retainedMechanisms.synergyGroups.find(
      (g) => g.equivalenceKey === wideEquivalenceKey,
    );
    expect(wideGroup?.specificity).toBe("deck-wide");
    const focusedGroup = pack.retainedMechanisms.synergyGroups.find(
      (g) => g.equivalenceKey !== wideEquivalenceKey,
    );
    expect(focusedGroup?.specificity).toBe("focused");

    // Empty "require state evaluation" placeholder filtered from goalActionCatalog.improveConsistency
    expect(
      pack.goalActionCatalog.improveConsistency.some(
        (t) => t.targetId === "goal:consistency:diag:synthetic-empty-state-eval",
      ),
    ).toBe(false);
  });
});
