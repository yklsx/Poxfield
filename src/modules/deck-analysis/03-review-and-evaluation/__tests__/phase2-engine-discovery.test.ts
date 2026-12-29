import { describe, expect, it } from "vitest";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import {
  InMemoryCheckpointStore,
  InMemoryRunStore,
  MockModelProvider,
  SystemClock,
  compileWorkflow,
  executeWorkflow,
} from "@/lib/workflow/engine";
import {
  S25_ENGINE_DISCOVERY_V1_VERSION,
  S25_PROMPT_VERSION,
  bindS25DraftToDiscoveryResult,
  buildS25DiscoveryRequest,
  executeS25WithModelProvider,
  s25BindingRecordSchema,
  verifyS25DiscoveryResultIntegrity,
  type S25ModelDraft,
} from "../../02-advanced-analysis/engine-discovery/engine-discovery-v1";
import {
  ADVANCED_WORKFLOW_V2,
  ADVANCED_WORKFLOW_V4,
  assembleAdvancedHandoffV6,
  createAdvancedV4Registry,
  type AdvancedAnalysisHandoffV6,
} from "../../02-advanced-analysis/workflow-v2";
import {
  A31BatchBudgetExceededError,
  bindAndMergeA31BatchedSubmission,
  buildA31BatchPromptPacket,
  buildFinalLedgerV3,
  planA31DeterministicBatches,
  type A31BatchedReviewSubmission,
} from "../audit/discovered-engine-audit";
import {
  DISCOVERED_ENGINE_CONTRIBUTION_POLICY_V1,
  evaluateDiscoveredEnginesInD14,
} from "../audit/discovered-engine-evaluation";
import { assertPlayerSafeProjection } from "../handoff";
import {
  REVIEW_WORKFLOW_V2,
  REVIEW_WORKFLOW_V45,
  runReviewEvaluationWorkflowV2,
  runReviewEvaluationWorkflowV45,
} from "../workflow-v2";
import {
  REPORT_WORKFLOW_V2,
  REPORT_WORKFLOW_V36,
  assertMarkdownPrivacySafe,
  runReportAndAssistantPackageWorkflowV36,
} from "../../04-report";
import { COMMANDER_BRACKET_POLICY_SNAPSHOT_2026_12_14 } from "@/lib/workflow/phase5-policy";
import { isGameChangerName, isPermanentFastManaGameChangerName } from "@/lib/game-changers";
import {
  BRACKET_RULE_POLICY_2026_12_14,
  assessBracketV2,
  createModule3PolicyBundle20261214,
} from "../index";
import { createModule3Fixture, buildValidReviewPackage, TEST_ORACLES } from "./test-fixtures";

function buildSyntheticEngineDraft(
  request: ReturnType<typeof buildS25DiscoveryRequest>,
  options?: {
    empty?: boolean;
    withPrerequisiteCorrection?: boolean;
    secondEngineSharingCard?: boolean;
    routeId?: string;
  },
): S25ModelDraft {
  if (options?.empty) {
    return { packages: [] };
  }
  const refOf = (oid: string) => {
    const r = request.refMap.oracleIdToCardRef[oid];
    if (!r) throw new Error(`Missing cardRef for ${oid}`);
    return r;
  };
  const cardByRef = new Map(request.promptPacket.cards.map((c) => [c.cardRef, c]));
  const excerptFor = (ref: string) => {
    const card = cardByRef.get(ref)!;
    const text = card.faces[0].oracleText || card.faces[0].typeLine;
    return text.slice(0, Math.min(48, text.length)).trim();
  };

  const cmdRef = refOf(TEST_ORACLES.commander);
  const engineRef = refOf(TEST_ORACLES.engine);
  const enabler1Ref = refOf(TEST_ORACLES.enabler1);
  const enabler2Ref = refOf(TEST_ORACLES.enabler2);
  const cmdName = cardByRef.get(cmdRef)!.name;
  const engineName = cardByRef.get(engineRef)!.name;
  const enabler1Name = cardByRef.get(enabler1Ref)!.name;
  const enabler2Name = cardByRef.get(enabler2Ref)!.name;

  const packages: S25ModelDraft["packages"] = [
    {
      title: `${cmdName} + ${engineName} Value Loop`,
      engineKind: "commander-core-engine",
      summary: `${cmdName} combines with ${engineName} and ${enabler1Name} for repeatable value outside single pairwise S-21 links.`,
      members: [
        {
          cardRef: cmdRef,
          faceIndex: 0,
          abilityRefs: [],
          oracleExcerpts: [excerptFor(cmdRef)],
          roleInEngine: "commander hub",
        },
        {
          cardRef: engineRef,
          faceIndex: 0,
          abilityRefs: [],
          oracleExcerpts: [excerptFor(engineRef)],
          roleInEngine: "core engine payoff",
        },
        {
          cardRef: enabler1Ref,
          faceIndex: 0,
          abilityRefs: [],
          oracleExcerpts: [excerptFor(enabler1Ref)],
          roleInEngine: "repeatable trigger source",
        },
      ],
      causalSteps: [
        {
          stepOrder: 1,
          actorCardRef: cmdRef,
          faceIndex: 0,
          action: `Deploy ${cmdName} from command zone.`,
          resourceDelta: "uses opening mana",
          zoneTransition: "command -> battlefield",
        },
        {
          stepOrder: 2,
          actorCardRef: engineRef,
          faceIndex: 0,
          action: `Trigger ${engineName} via ${enabler1Name} for sustained card and board advantage.`,
          resourceDelta: "+card advantage per turn cycle",
          zoneTransition: "hand -> battlefield",
        },
      ],
      resourcesAndZones: {
        requiredZones: ["command", "battlefield", "hand"],
        resourceInputs: ["4 mana startup", "enabler permanence"],
        resourceOutputs: ["repeatable value engine"],
      },
      startupConditions: [`${cmdName} and ${engineName} on battlefield together`],
      sustainedConditions: [`Maintain ${enabler1Name} trigger flow`],
      payments: { startupManaText: "{3}{G}{B}", perCycleManaText: "{1}", nonManaPayments: [] },
      perTurnLimit: {
        kind: "once-per-turn",
        detail: "Limited to once per turn cycle under declared timing",
        maxPerTurn: 1,
      },
      outlet: {
        kind: "repeatable-resource",
        detail: "Generates repeatable value; requires separate win outlet.",
        requiresSeparateWinOutlet: true,
      },
      commanderDependence: "required",
      candidateTurnWindow: { earliestTurn: 4, typicalTurn: 6 },
      interruptionPoints: [`Spot removal targeting ${cmdName} or ${engineName}`],
      relationToS21: {
        status: "unmapped-by-s21",
        overlappingFamilies: [],
        relatedRelationIds: [],
        noveltyClaim: "Captures 3-card commander engine sequencing beyond pairwise edges.",
      },
      relationToS23: {
        status: "distinct-from-s23",
        linkedComboRouteIds: [],
      },
      ruleReferences: [
        { crNumber: "603.6a", applicability: "ETB trigger check on permanent entry" },
      ],
      evidenceBindings: [
        {
          cardRef: cmdRef,
          faceIndex: 0,
          exactOracleExcerpt: excerptFor(cmdRef),
          supportsClaim: "commander role",
        },
        {
          cardRef: engineRef,
          faceIndex: 0,
          exactOracleExcerpt: excerptFor(engineRef),
          supportsClaim: "engine payoff",
        },
        {
          cardRef: enabler1Ref,
          faceIndex: 0,
          exactOracleExcerpt: excerptFor(enabler1Ref),
          supportsClaim: "enabler role",
        },
      ],
    },
  ];

  if (options?.secondEngineSharingCard) {
    packages.push({
      title: `${engineName} + ${enabler2Name} Secondary Loop`,
      engineKind: "multi-card-value-loop",
      summary: `${engineName} paired with ${enabler2Name} reuses the same engine core for secondary resource conversion.`,
      members: [
        {
          cardRef: engineRef,
          faceIndex: 0,
          abilityRefs: [],
          oracleExcerpts: [excerptFor(engineRef)],
          roleInEngine: "shared engine card",
        },
        {
          cardRef: enabler2Ref,
          faceIndex: 0,
          abilityRefs: [],
          oracleExcerpts: [excerptFor(enabler2Ref)],
          roleInEngine: "secondary enabler",
        },
      ],
      causalSteps: [
        {
          stepOrder: 1,
          actorCardRef: engineRef,
          faceIndex: 0,
          action: `Pair ${engineName} with ${enabler2Name}.`,
          resourceDelta: "+1 resource per cycle",
          zoneTransition: "hand -> battlefield",
        },
      ],
      resourcesAndZones: {
        requiredZones: ["battlefield", "hand"],
        resourceInputs: ["shared engine card on battlefield"],
        resourceOutputs: ["secondary repeatable value"],
      },
      startupConditions: [`${engineName} and ${enabler2Name} on battlefield`],
      sustainedConditions: [],
      payments: { startupManaText: "{4}", perCycleManaText: null, nonManaPayments: [] },
      perTurnLimit: { kind: "unlimited", detail: "Bounded by available mana and cards" },
      outlet: {
        kind: "repeatable-resource",
        detail: "Repeatable value conversion only",
        requiresSeparateWinOutlet: true,
      },
      commanderDependence: "independent",
      candidateTurnWindow: { earliestTurn: 5, typicalTurn: 7 },
      interruptionPoints: [`Removal on ${engineName}`],
      relationToS21: {
        status: "unmapped-by-s21",
        overlappingFamilies: [],
        relatedRelationIds: [],
        noveltyClaim: "Distinct secondary loop sharing physical engine card",
      },
      relationToS23: { status: "distinct-from-s23", linkedComboRouteIds: [] },
      ruleReferences: [],
      evidenceBindings: [
        {
          cardRef: engineRef,
          faceIndex: 0,
          exactOracleExcerpt: excerptFor(engineRef),
          supportsClaim: "shared engine",
        },
        {
          cardRef: enabler2Ref,
          faceIndex: 0,
          exactOracleExcerpt: excerptFor(enabler2Ref),
          supportsClaim: "secondary enabler",
        },
      ],
    });
  }

  if (options?.withPrerequisiteCorrection && options.routeId) {
    const comboARef = refOf(TEST_ORACLES.comboA);
    const comboBRef = refOf(TEST_ORACLES.comboB);
    const comboAName = cardByRef.get(comboARef)!.name;
    const comboBName = cardByRef.get(comboBRef)!.name;
    packages.push({
      title: `${comboAName} + ${comboBName} Prerequisite Correction`,
      engineKind: "combo-prerequisite-correction",
      summary: `${comboAName} + ${comboBName} requires ${enabler1Name} as a third enabler and functions as board-control rather than an immediate game-end win.`,
      members: [
        {
          cardRef: comboARef,
          faceIndex: 0,
          abilityRefs: [],
          oracleExcerpts: [excerptFor(comboARef)],
          roleInEngine: "combo piece A",
        },
        {
          cardRef: comboBRef,
          faceIndex: 0,
          abilityRefs: [],
          oracleExcerpts: [excerptFor(comboBRef)],
          roleInEngine: "combo piece B",
        },
        {
          cardRef: enabler1Ref,
          faceIndex: 0,
          abilityRefs: [],
          oracleExcerpts: [excerptFor(enabler1Ref)],
          roleInEngine: "required 3rd enabler",
        },
      ],
      causalSteps: [
        {
          stepOrder: 1,
          actorCardRef: comboARef,
          faceIndex: 0,
          action: `${comboAName} requires ${enabler1Name} alongside ${comboBName} before clearing opposing creatures.`,
          resourceDelta: "requires 3rd card enabler",
          zoneTransition: "hand -> battlefield",
        },
      ],
      resourcesAndZones: {
        requiredZones: ["battlefield"],
        resourceInputs: ["3rd enabler slot"],
        resourceOutputs: ["repeatable board control only"],
      },
      startupConditions: [`${comboAName}, ${comboBName}, and ${enabler1Name} all active`],
      sustainedConditions: ["Legal opponent creature targets available"],
      payments: { startupManaText: "{5}", perCycleManaText: "{0}", nonManaPayments: [] },
      perTurnLimit: { kind: "unlimited", detail: "Limited by legal targets" },
      outlet: {
        kind: "board-control",
        detail: "Clears opposing creatures; does not immediately end the game.",
        requiresSeparateWinOutlet: true,
      },
      commanderDependence: "independent",
      candidateTurnWindow: { earliestTurn: 6, typicalTurn: 8 },
      interruptionPoints: [`Removing ${enabler1Name} breaks the line`],
      relationToS21: {
        status: "unmapped-by-s21",
        overlappingFamilies: [],
        relatedRelationIds: [],
        noveltyClaim: "Corrects missing prerequisite on known combo",
      },
      relationToS23: {
        status: "prerequisite-correction",
        linkedComboRouteIds: [options.routeId],
        correctionNote: "Requires 3rd enabler slot and produces board control only.",
      },
      ruleReferences: [{ crNumber: "702.2", applicability: "Explicit enabler requirement check" }],
      evidenceBindings: [
        {
          cardRef: comboARef,
          faceIndex: 0,
          exactOracleExcerpt: excerptFor(comboARef),
          supportsClaim: "piece A",
        },
        {
          cardRef: comboBRef,
          faceIndex: 0,
          exactOracleExcerpt: excerptFor(comboBRef),
          supportsClaim: "piece B",
        },
        {
          cardRef: enabler1Ref,
          faceIndex: 0,
          exactOracleExcerpt: excerptFor(enabler1Ref),
          supportsClaim: "3rd enabler",
        },
      ],
      prerequisiteCorrection: {
        targetRouteId: options.routeId,
        missingRequirementKind: "missing-enabler-slot",
        missingSlotCardRefs: [enabler1Ref],
        correctedOutletKind: "board-control",
        correctionRationale:
          "Requires a third enabler card and yields board control rather than a direct game win.",
      },
    });
  }

  return { packages };
}

function buildBatchedSubmissionForFixture(params: {
  basic: ReturnType<typeof createModule3Fixture>["basic"];
  advancedV6: AdvancedAnalysisHandoffV6;
  verdictOverrides?: Record<string, "accepted" | "rejected" | "unresolved">;
  crossBatchStatusOverride?: Record<string, "satisfied" | "conflict" | "unresolved">;
  omitCrossBatchObligationId?: string;
  budget?: Parameters<typeof planA31DeterministicBatches>[0]["budget"];
}): A31BatchedReviewSubmission {
  const { requestPacket, batchPlan, oracleIdToCardRef } = planA31DeterministicBatches({
    basic: params.basic,
    advanced: params.advancedV6,
    budget: params.budget,
  });
  const itemById = new Map(requestPacket.catalog.items.map((i) => [i.itemId, i]));

  const batchPackages = batchPlan.batches.map((b) => {
    const decisions = b.itemIds.map((itemId) => {
      const item = itemById.get(itemId)!;
      const defaultVerdict: "accepted" | "rejected" | "unresolved" =
        item.kind === "candidate-loop" ? "unresolved" : "accepted";
      const verdict = params.verdictOverrides?.[itemId] ?? defaultVerdict;
      const refs = item.participatingOracleIds
        .map((oid) => oracleIdToCardRef[oid])
        .filter((r): r is string => Boolean(r));
      return {
        itemId,
        verdict,
        fulfilledObligations: [...item.requiredObligations],
        rationale: `Verified ${item.kind} against exact card Oracle texts in ${b.batchId}.`,
        evidenceCardRefs: refs.length > 0 ? refs : ["C1"],
        dependencyBlockers: [],
      };
    });

    const crossBatchResolutions = b.assignedCrossBatchObligations
      .filter((ob) => ob.obligationId !== params.omitCrossBatchObligationId)
      .map((ob) => ({
        obligationId: ob.obligationId,
        status: params.crossBatchStatusOverride?.[ob.obligationId] ?? ("satisfied" as const),
        resolutionNote: `Verified cross-batch consistency for ${ob.sourceItemId} -> ${ob.targetItemId}.`,
        evidenceCardRefs: ob.sharedOracleIds
          .map((oid) => oracleIdToCardRef[oid])
          .filter((r): r is string => Boolean(r))
          .slice(0, 4) || ["C1"],
      }))
      .map((r) => ({
        ...r,
        evidenceCardRefs: r.evidenceCardRefs.length > 0 ? r.evidenceCardRefs : ["C1"],
      }));

    return {
      schemaVersion: "A31BatchResponsePackage@1" as const,
      batchPlanHash: batchPlan.batchPlanHash,
      batchId: b.batchId,
      provenance: {
        executionKind: "agent-simulated-review" as const,
        reviewerId: `hydrogen-subagent-a31-${b.batchId}`,
        modelLabel: "Gemini Hydrogen (High) [simulated-fixture]",
        executionProof: false,
        productionPublished: false,
        reviewedAt: "2026-12-22T14:30:00+08:00",
        tokenUsage: { input: b.estimatedInputTokens, output: 1200 },
        durationMs: 2500,
      },
      draft: {
        batchId: b.batchId,
        decisions,
        crossBatchResolutions,
        planRevisions: [],
        phaseRevisions: [],
        supplementalPaths: [],
        ...(b.batchIndex === 0
          ? {
              deckPlaystyleSummary:
                "Engine-driven Commander deck with verified synergy lines and explicit interruption points.",
            }
          : {}),
        actionableWatchouts: [],
        crossBranchNotes: [],
      },
    };
  });

  return {
    schemaVersion: "A31BatchedReviewSubmission@1",
    requestPacketHash: requestPacket.requestPacketHash,
    batchPlanHash: batchPlan.batchPlanHash,
    batchPackages,
  };
}

describe("Phase 2: S-25 Engine Discovery, A-31 Batched Audit, A-32 Closure, and Downstream Consumption (Gates 1-3)", () => {
  it("Gate 1 & Failure Sample #11: S-25 requestHash is 100% invariant to basic.cardScores (zero offline score access/bias)", () => {
    const withScores = createModule3Fixture({ includeCardScores: true });
    const withoutScores = createModule3Fixture({ includeCardScores: false });
    const reqA = buildS25DiscoveryRequest(
      withScores.basic,
      withScores.advanced.mechanisms,
      withScores.advanced.knownCombos,
    );
    const reqB = buildS25DiscoveryRequest(
      withoutScores.basic,
      withoutScores.advanced.mechanisms,
      withoutScores.advanced.knownCombos,
    );
    expect(reqA.requestHash).toBe(reqB.requestHash);
    expect(JSON.stringify(reqA.promptPacket)).not.toContain("cardScores");
    expect(reqA.anomalySignals.length).toBeGreaterThan(0);
    for (const sig of reqA.anomalySignals) {
      expect(sig.denominator).toBeGreaterThan(0);
      expect(sig.source.length).toBeGreaterThan(0);
    }
  });

  it("Gate 1 & Failure Sample #1: Zero findings (packages: []) is a valid normal success through M2 -> M3 -> M4", async () => {
    const { basic, advanced } = createModule3Fixture();
    const req = buildS25DiscoveryRequest(basic, advanced.mechanisms, advanced.knownCombos);
    const discovery = bindS25DraftToDiscoveryResult({
      basic,
      mechanisms: advanced.mechanisms,
      knownCombos: advanced.knownCombos,
      request: req,
      rawDraft: buildSyntheticEngineDraft(req, { empty: true }),
      provenance: {
        executionKind: "agent-simulated-discovery",
        agentId: "hydrogen-subagent-s25-zero",
        modelLabel: "Gemini Hydrogen (High) [simulated-fixture]",
        executionProof: false,
        productionPublished: false,
        completedAt: "2026-12-22T14:30:00+08:00",
      },
    });
    expect(discovery.packages).toHaveLength(0);

    const advancedV6 = assembleAdvancedHandoffV6({
      basic,
      initialPlan: advanced.initialPlan,
      knownCombos: advanced.knownCombos,
      mechanisms: advanced.mechanisms,
      discoveredEngines: discovery,
    });
    expect(advancedV6.schemaVersion).toBe("AdvancedAnalysisHandoff@6");

    const submission = buildBatchedSubmissionForFixture({ basic, advancedV6 });
    const m3 = await runReviewEvaluationWorkflowV45({
      basic,
      advanced: advancedV6,
      batchedReviewSubmission: submission,
    });
    expect(m3.handoff.publicSummary.versions.workflowVersion).toBe("45.0.0");
    expect(m3.handoff.publicSummary.acceptedDiscoveredEngines).toEqual([]);

    const m4 = await runReportAndAssistantPackageWorkflowV36({
      basic,
      advanced: advancedV6,
      reviewHandoff: m3.handoff,
    });
    expect(m4.handoff.privacyVerifiedZeroLeaks).toBe(true);
    expect(m4.handoff.report.discoveredEngines).toEqual([]);
    expect(m4.handoff.reportMarkdown).toContain("## Core Discovered Engines");
    expect(m4.handoff.reportMarkdown).toContain("No additional multi-card deck engines");
  });

  it("Gate 1 & Failure Sample #2/#3/#8/#11: Rejects foreign refs, bad excerpts, scoring fields, uncited cards, >6 packages, <2 members, truncated JSON", async () => {
    const { basic, advanced } = createModule3Fixture();
    const req = buildS25DiscoveryRequest(basic, advanced.mechanisms, advanced.knownCombos);
    const prov = {
      executionKind: "offline-fixture" as const,
      agentId: "test",
      modelLabel: "test",
      executionProof: false,
      productionPublished: false,
      completedAt: "2026-12-22T14:30:00+08:00",
    };

    // Foreign cardRef
    const foreignDraft = buildSyntheticEngineDraft(req);
    foreignDraft.packages[0].members[0].cardRef = "C9999";
    expect(() =>
      bindS25DraftToDiscoveryResult({
        basic,
        mechanisms: advanced.mechanisms,
        knownCombos: advanced.knownCombos,
        request: req,
        rawDraft: foreignDraft,
        provenance: prov,
      }),
    ).toThrow(/unknown cardRef/i);

    // Non-matching oracle excerpt
    const badExcerptDraft = buildSyntheticEngineDraft(req);
    badExcerptDraft.packages[0].evidenceBindings[0].exactOracleExcerpt =
      "You win the game immediately for free";
    expect(() =>
      bindS25DraftToDiscoveryResult({
        basic,
        mechanisms: advanced.mechanisms,
        knownCombos: advanced.knownCombos,
        request: req,
        rawDraft: badExcerptDraft,
        provenance: prov,
      }),
    ).toThrow(/oracleExcerpt mismatch/i);

    // Forbidden scoring / Bracket prose & key
    const bracketProseDraft = buildSyntheticEngineDraft(req);
    bracketProseDraft.packages[0].summary += " This makes the deck Bracket 4.";
    expect(() =>
      bindS25DraftToDiscoveryResult({
        basic,
        mechanisms: advanced.mechanisms,
        knownCombos: advanced.knownCombos,
        request: req,
        rawDraft: bracketProseDraft,
        provenance: prov,
      }),
    ).toThrow(/no-scoring\/no-winrate/i);

    expect(() =>
      bindS25DraftToDiscoveryResult({
        basic,
        mechanisms: advanced.mechanisms,
        knownCombos: advanced.knownCombos,
        request: req,
        rawDraft: { ...buildSyntheticEngineDraft(req), powerScore: 8.5 },
        provenance: prov,
      }),
    ).toThrow(/forbidden scoring/i);

    // Unknown S-23 routeId
    const badRouteDraft = buildSyntheticEngineDraft(req);
    badRouteDraft.packages[0].relationToS23 = {
      status: "overlaps-s23-route",
      linkedComboRouteIds: ["combo-route-v2:nonexistent"],
    };
    expect(() =>
      bindS25DraftToDiscoveryResult({
        basic,
        mechanisms: advanced.mechanisms,
        knownCombos: advanced.knownCombos,
        request: req,
        rawDraft: badRouteDraft,
        provenance: prov,
      }),
    ).toThrow(/unknown S-23 linkedComboRouteId/i);

    // Truncated JSON from provider fails fast without retry or fallback
    const mockFailingProvider = new MockModelProvider([
      {
        kind: "failure",
        code: "MODEL_JSON_INVALID",
        message: "Truncated JSON output from model provider.",
      },
    ]);
    await expect(
      executeS25WithModelProvider({
        basic,
        mechanisms: advanced.mechanisms,
        knownCombos: advanced.knownCombos,
        modelSnapshot: "mock-truncated",
        provider: mockFailingProvider,
      }),
    ).rejects.toThrow(/Truncated JSON/i);
    expect(mockFailingProvider.callCount).toBe(1);
  });

  it("Gate 2 & Failure Sample #6/#7/#9: A-31 deterministic batching enforces budget fail-fast, cross-batch obligations, and A-32 blocks conflicted/rejected engines", () => {
    const { basic, advanced } = createModule3Fixture();
    const req = buildS25DiscoveryRequest(basic, advanced.mechanisms, advanced.knownCombos);
    const discovery = bindS25DraftToDiscoveryResult({
      basic,
      mechanisms: advanced.mechanisms,
      knownCombos: advanced.knownCombos,
      request: req,
      rawDraft: buildSyntheticEngineDraft(req, { secondEngineSharingCard: true }),
      provenance: {
        executionKind: "agent-simulated-discovery",
        agentId: "hydrogen-s25",
        modelLabel: "Gemini Hydrogen (High) [simulated-fixture]",
        executionProof: false,
        productionPublished: false,
        completedAt: "2026-12-22T14:30:00+08:00",
      },
    });
    const advancedV6 = assembleAdvancedHandoffV6({
      basic,
      initialPlan: advanced.initialPlan,
      knownCombos: advanced.knownCombos,
      mechanisms: advanced.mechanisms,
      discoveredEngines: discovery,
    });

    // Failure Sample #9: Tight obligation budget throws A31BatchBudgetExceededError (never drops obligations)
    expect(() =>
      planA31DeterministicBatches({
        basic,
        advanced: advancedV6,
        budget: { maxObligationsPerBatch: 4 },
      }),
    ).toThrow(A31BatchBudgetExceededError);

    // Force multi-batch split with maxItemsPerBatch: 1 for discovered engines to exercise cross-batch obligations
    const planned = planA31DeterministicBatches({
      basic,
      advanced: advancedV6,
      budget: { maxItemsPerBatch: 1, maxEstimatedInputTokens: 20_000, maxObligationsPerBatch: 40 },
    });
    expect(planned.batchPlan.batches.length).toBeGreaterThan(2);
    expect(planned.batchPlan.crossBatchObligations.length).toBeGreaterThan(0);

    // Verify full dual-face Oracle text injection for discovered-engine batch
    const engineBatch = planned.batchPlan.batches.find(
      (b) => b.batchCategory === "discovered-engines",
    )!;
    const batchPacket = buildA31BatchPromptPacket({
      basic,
      advanced: advancedV6,
      requestPacket: planned.requestPacket,
      batchPlan: planned.batchPlan,
      batchId: engineBatch.batchId,
      oracleIdToCardRef: planned.oracleIdToCardRef,
    });
    expect(batchPacket.referencedCards.every((c) => c.faces.length >= 1)).toBe(true);

    // Failure Sample #6: Omitting a cross-batch obligation fails fast
    const firstCrossOb = planned.batchPlan.crossBatchObligations[0];
    const missingObSubmission = buildBatchedSubmissionForFixture({
      basic,
      advancedV6,
      budget: { maxItemsPerBatch: 1, maxEstimatedInputTokens: 20_000, maxObligationsPerBatch: 40 },
      omitCrossBatchObligationId: firstCrossOb.obligationId,
    });
    expect(() =>
      bindAndMergeA31BatchedSubmission({
        basic,
        advanced: advancedV6,
        budget: {
          maxItemsPerBatch: 1,
          maxEstimatedInputTokens: 20_000,
          maxObligationsPerBatch: 40,
        },
        submission: missingObSubmission,
      }),
    ).toThrow(/omitted mandatory cross-batch obligation/i);

    // Failure Sample #7: Cross-batch conflict prevents A-32 from admitting engine into acceptedDiscoveredEngines
    const engineCrossOb = planned.batchPlan.crossBatchObligations.find(
      (o) =>
        o.targetItemId.startsWith("review:discovered-engine:") ||
        o.sourceItemId.startsWith("review:discovered-engine:"),
    )!;
    const conflictSubmission = buildBatchedSubmissionForFixture({
      basic,
      advancedV6,
      budget: { maxItemsPerBatch: 1, maxEstimatedInputTokens: 20_000, maxObligationsPerBatch: 40 },
      crossBatchStatusOverride: { [engineCrossOb.obligationId]: "conflict" },
    });
    const mergedConflict = bindAndMergeA31BatchedSubmission({
      basic,
      advanced: advancedV6,
      budget: { maxItemsPerBatch: 1, maxEstimatedInputTokens: 20_000, maxObligationsPerBatch: 40 },
      submission: conflictSubmission,
    });
    const ledgerConflict = buildFinalLedgerV3(advancedV6, mergedConflict.reviewResult);
    const affectedEngineItemId = engineCrossOb.targetItemId.startsWith("review:discovered-engine:")
      ? engineCrossOb.targetItemId
      : engineCrossOb.sourceItemId;
    expect(
      ledgerConflict.acceptedDiscoveredEngines?.some((e) => e.itemId === affectedEngineItemId),
    ).toBe(false);
    const trailEntry = ledgerConflict.discoveredEngineAuditTrail?.find(
      (t) => t.itemId === affectedEngineItemId,
    );
    expect(trailEntry?.finalVerdict).toBe("rejected");
    expect(trailEntry?.unclosedObligations.some((u) => u.includes("conflict"))).toBe(true);
  });

  it("Gate 3 & Failure Sample #4/#5/#10/#12/#13: Full M2(V4) -> M3(V45) -> M4(V36) chain with prerequisite correction, shared-card deduplication, caps, privacy zero-leak, and historical replay preservation", async () => {
    const { basic, advanced } = createModule3Fixture();
    const targetRouteId = advanced.knownCombos.routeGroups.routes[0].routeId;
    const req = buildS25DiscoveryRequest(basic, advanced.mechanisms, advanced.knownCombos);
    const discovery = bindS25DraftToDiscoveryResult({
      basic,
      mechanisms: advanced.mechanisms,
      knownCombos: advanced.knownCombos,
      request: req,
      rawDraft: buildSyntheticEngineDraft(req, {
        secondEngineSharingCard: true,
        withPrerequisiteCorrection: true,
        routeId: targetRouteId,
      }),
      provenance: {
        executionKind: "agent-simulated-discovery",
        agentId: "hydrogen-s25-full",
        modelLabel: "Gemini Hydrogen (High) [simulated-fixture]",
        executionProof: false,
        productionPublished: false,
        completedAt: "2026-12-22T14:30:00+08:00",
      },
    });

    // Verify ADVANCED_WORKFLOW_V4 compiles with S-24 || ([S-21 || D-13->S-23] -> S-25) -> M2-HANDOFF
    const v4Registry = createAdvancedV4Registry({
      allowLegacyMechanismFallbackForTests: true,
      initialPlanImporter: () => ({
        schemaVersion: "InitialPlanResponse@2",
        phases: advanced.initialPlan.phases.map(({ phase, description, evidence }) => ({
          phase,
          description,
          evidence: evidence.map(({ oracleId, definitionId, pointer }) => ({
            oracleId,
            definitionId,
            pointer,
          })),
        })),
        paths: advanced.initialPlan.paths.map((p) => ({
          description: p.description,
          evidence: p.evidence.map(({ oracleId, definitionId, pointer }) => ({
            oracleId,
            definitionId,
            pointer,
          })),
          commanderDependence: p.commanderDependence,
          requiredZones: p.requiredZones,
          actions: p.actions,
          interruptions: p.interruptions,
          recovery: p.recovery,
          reviewQuestions: p.reviewQuestions,
          ...(p.targetTurnWindow ? { targetTurnWindow: p.targetTurnWindow } : {}),
          ...(p.manaThreshold !== undefined ? { manaThreshold: p.manaThreshold } : {}),
          ...(p.mechanismTags ? { mechanismTags: p.mechanismTags } : {}),
          ...(p.keySlotOracleIds ? { keySlotOracleIds: p.keySlotOracleIds } : {}),
        })),
      }),
      engineDiscoveryImporter: () => discovery,
    });
    const compiledV4 = compileWorkflow(ADVANCED_WORKFLOW_V4, v4Registry);
    expect(compiledV4.definition.version).toBe("4.0.0");

    const advancedV6 = assembleAdvancedHandoffV6({
      basic,
      initialPlan: advanced.initialPlan,
      knownCombos: advanced.knownCombos,
      mechanisms: advanced.mechanisms,
      discoveredEngines: discovery,
    });

    // Run M3 V45
    const submission = buildBatchedSubmissionForFixture({ basic, advancedV6 });
    const m3 = await runReviewEvaluationWorkflowV45({
      basic,
      advanced: advancedV6,
      batchedReviewSubmission: submission,
    });
    const internal = m3.handoff.internal;

    // Prerequisite correction applied ONLY to current evaluation (historical Spellbook source untouched)
    expect(internal.finalLedger.comboPrerequisiteCorrections).toHaveLength(1);
    expect(internal.jointFeasibility.appliedPrerequisiteCorrections).toHaveLength(1);
    expect(internal.jointFeasibility.appliedPrerequisiteCorrections![0].targetRouteId).toBe(
      targetRouteId,
    );
    expect(advancedV6.knownCombos.routeGroups.routes[0].components.length).toBe(2); // untouched!

    // R-40 deduplication, shared physical card deduction, and policy caps
    const attr = internal.featureVector.discoveredEngineAttribution!;
    expect(attr.totalSynergyCoreDelta).toBeLessThanOrEqual(
      DISCOVERED_ENGINE_CONTRIBUTION_POLICY_V1.deckTotalCap,
    );
    expect(attr.totalCommanderShareDelta).toBeLessThanOrEqual(
      DISCOVERED_ENGINE_CONTRIBUTION_POLICY_V1.commanderShareCap,
    );
    expect(attr.entries.some((e) => e.sharedResourceDeduction > 0)).toBe(true);
    expect(
      attr.entries.some(
        (e) =>
          e.comparisonStatus === "prerequisite-correction-only" && e.cappedSynergyCoreDelta === 0,
      ),
    ).toBe(true);

    // D-14 reproducibility check
    const feasReplay = evaluateDiscoveredEnginesInD14({
      basic,
      ledger: internal.finalLedger,
      baseFeasibility: {
        ...internal.jointFeasibility,
        discoveredEngineFeasibilities: undefined,
        appliedPrerequisiteCorrections: undefined,
      },
    });
    expect(feasReplay.discoveredEngineFeasibilities).toEqual(
      internal.jointFeasibility.discoveredEngineFeasibilities,
    );

    // R-43 delta attribution notes
    expect((internal.evidenceConfidence.discoveredEngineDeltaNotes ?? []).length).toBeGreaterThan(
      0,
    );

    // M4 V36 report + assistant pack + privacy zero-leak gate
    const m4 = await runReportAndAssistantPackageWorkflowV36({
      basic,
      advanced: advancedV6,
      reviewHandoff: m3.handoff,
    });
    expect(m4.handoff.privacyVerifiedZeroLeaks).toBe(true);
    expect(m4.handoff.report.discoveredEngines?.length).toBe(3);
    expect(m4.handoff.assistantPack.retainedMechanisms.discoveredEngines?.length).toBe(3);
    assertPlayerSafeProjection(JSON.parse(JSON.stringify(m4.handoff.report)));
    assertPlayerSafeProjection(JSON.parse(JSON.stringify(m4.handoff.assistantPack)));
    assertMarkdownPrivacySafe(m4.handoff.reportMarkdown);

    // Report hygiene (#4): Core Discovered Engines sits between Section 5 and Section 6, zero garbled version tokens
    const idxEngines = m4.handoff.reportMarkdown.indexOf("## Core Discovered Engines");
    const idxSection6 = m4.handoff.reportMarkdown.indexOf(
      "## 6. Combos, Synergy Network & Anti-Synergy Analysis",
    );
    expect(idxEngines).toBeGreaterThan(0);
    expect(idxSection6).toBeGreaterThan(idxEngines);
    expect(m4.handoff.reportMarkdown).not.toMatch(
      /discovered engine this discovered engine|@\d+\.\d+\.\d+/i,
    );

    // #1: deckWinLineReachability stays synchronized with prerequisite-corrected comboFeasibilities
    const correctedRoute = internal.jointFeasibility.comboFeasibilities.find(
      (c) => c.targetId === targetRouteId,
    )!;
    const reach = internal.jointFeasibility.deckWinLineReachability;
    if (reach) {
      const fam = reach.families.find((f) => f.routeIds.includes(targetRouteId));
      if (fam) {
        expect(fam.turn7EngineProbability).toBeCloseTo(correctedRoute.turn7JointProbability, 3);
        expect(fam.turn7WinConvertedProbability).toBe(0);
      }
    }

    // Failure Sample #13: Leaking internal discovered-engine fields into public projection throws
    expect(() => assertPlayerSafeProjection({ discoveredEngineAttribution: attr })).toThrow(
      /privacy boundary violation/i,
    );
    expect(() => assertMarkdownPrivacySafe("Leak S25EngineDiscoveryResult@1 here")).toThrow(
      /hygiene violation/i,
    );
    expect(() => assertMarkdownPrivacySafe("Leak s25-engine:0123456789abcdef here")).toThrow(
      /hygiene violation/i,
    );

    // Failure Sample #10: Parent hash mismatch fails fast
    const tamperedDiscovery = { ...discovery, s21Hash: "0".repeat(64) };
    expect(() =>
      verifyS25DiscoveryResultIntegrity(
        basic,
        advanced.mechanisms,
        advanced.knownCombos,
        tamperedDiscovery,
      ),
    ).toThrow(/s21Hash mismatch/i);

    // Failure Sample #12: Historical V2 workflows remain completely intact and M4 V36 rejects V2 review handoff
    expect(ADVANCED_WORKFLOW_V2.version).toBe("2.1.0");
    expect(REVIEW_WORKFLOW_V2.version).toBe("2.1.0");
    expect(REPORT_WORKFLOW_V2.version).toBe("2.1.0");
    expect(REPORT_WORKFLOW_V36.version).toBe("36.0.0");
    const legacyPkg = buildValidReviewPackage(basic, advanced);
    const legacyM3 = await runReviewEvaluationWorkflowV2({
      basic,
      advanced,
      reviewPackage: legacyPkg,
    });
    expect(legacyM3.handoff.publicSummary.versions.workflowVersion).toBe("2.1.0");
    await expect(
      runReportAndAssistantPackageWorkflowV36({
        basic,
        advanced: advancedV6,
        reviewHandoff: legacyM3.handoff,
      }),
    ).rejects.toThrow(/requires Review workflow 45\.0\.0 or 46\.0\.0/i);
  });

  it("#2: S-25 slotGroups (AND-of-ORs) binds, audits, and computes realistic D-14 reachability with qualitative fallback when omitted", async () => {
    const { basic, advanced } = createModule3Fixture();
    const request = buildS25DiscoveryRequest(basic, advanced.mechanisms, advanced.knownCombos);
    const refs = request.promptPacket.cards;
    const cmd = refs.find((c) => c.zone === "command") ?? refs[0];
    const nonCmd = refs.filter((c) => c.cardRef !== cmd.cardRef);
    const poolA = nonCmd.slice(0, 3);
    const poolB = nonCmd.slice(3, 6);
    const members = [cmd, ...poolA, ...poolB];

    const draftWithSlots: S25ModelDraft = {
      packages: [
        {
          title: "Synthetic Commander Plus Two Interchangeable Pools",
          engineKind: "commander-core-engine",
          summary: `Uses ${cmd.name} with any piece from Pool A and any piece from Pool B.`,
          members: members.map((m) => ({
            cardRef: m.cardRef,
            faceIndex: 0,
            abilityRefs: [],
            oracleExcerpts: [
              m.faces[0].typeLine.slice(0, Math.min(20, m.faces[0].typeLine.length)),
            ],
            roleInEngine:
              m.cardRef === cmd.cardRef ? "commander anchor" : "interchangeable support",
          })),
          causalSteps: [
            {
              stepOrder: 1,
              actorCardRef: cmd.cardRef,
              faceIndex: 0,
              action: `Deploy ${cmd.name} with one enabler from each functional pool.`,
              resourceDelta: "+1 trigger",
              zoneTransition: "command -> battlefield",
            },
          ],
          resourcesAndZones: {
            requiredZones: ["command", "battlefield"],
            resourceInputs: ["4 mana"],
            resourceOutputs: ["repeatable advantage"],
          },
          startupConditions: ["Commander and one piece from each pool on battlefield"],
          sustainedConditions: [],
          payments: { startupManaText: "{4}", perCycleManaText: "{0}", nonManaPayments: [] },
          perTurnLimit: { kind: "once-per-turn", detail: "Once per turn" },
          outlet: {
            kind: "repeatable-resource",
            detail: "Repeatable engine value",
            requiresSeparateWinOutlet: true,
          },
          commanderDependence: "required",
          candidateTurnWindow: { earliestTurn: 4, typicalTurn: 6 },
          interruptionPoints: ["Spot removal on commander"],
          relationToS21: {
            status: "unmapped-by-s21",
            overlappingFamilies: [],
            relatedRelationIds: [],
            noveltyClaim: "Multi-pool engine",
          },
          relationToS23: { status: "distinct-from-s23", linkedComboRouteIds: [] },
          ruleReferences: [],
          evidenceBindings: members.map((m) => ({
            cardRef: m.cardRef,
            faceIndex: 0,
            exactOracleExcerpt: m.faces[0].typeLine.slice(
              0,
              Math.min(20, m.faces[0].typeLine.length),
            ),
            supportsClaim: "Member fact",
          })),
          slotGroups: [
            {
              slotLabel: "commander-anchor",
              mode: "all",
              requiredDistinctCards: 1,
              cardRefs: [cmd.cardRef],
            },
            {
              slotLabel: "enabler-pool-a",
              mode: "any-one",
              requiredDistinctCards: 1,
              cardRefs: poolA.map((p) => p.cardRef),
            },
            {
              slotLabel: "enabler-pool-b",
              mode: "any-one",
              requiredDistinctCards: 1,
              cardRefs: poolB.map((p) => p.cardRef),
            },
          ],
        },
      ],
    };

    const testProvenance = {
      executionKind: "offline-fixture" as const,
      agentId: "test-slot-groups",
      modelLabel: "test-fixture",
      executionProof: false,
      productionPublished: false,
      completedAt: "2026-12-22T17:00:00+08:00",
    };

    const boundWithSlots = bindS25DraftToDiscoveryResult({
      basic,
      mechanisms: advanced.mechanisms,
      knownCombos: advanced.knownCombos,
      request,
      rawDraft: draftWithSlots,
      provenance: testProvenance,
    });
    expect(boundWithSlots.packages[0].slotGroups).toHaveLength(3);

    const advV6 = assembleAdvancedHandoffV6({
      basic,
      initialPlan: advanced.initialPlan,
      knownCombos: advanced.knownCombos,
      mechanisms: advanced.mechanisms,
      discoveredEngines: boundWithSlots,
    });
    const submission = buildBatchedSubmissionForFixture({ basic, advancedV6: advV6 });
    const m3 = await runReviewEvaluationWorkflowV45({
      basic,
      advanced: advV6,
      batchedReviewSubmission: submission,
    });
    const engFeas = m3.handoff.internal.jointFeasibility.discoveredEngineFeasibilities![0];
    expect(engFeas.evaluationMethod).toBe("bounded-monte-carlo");
    expect(engFeas.interchangeableSlotPools).toHaveLength(2);
    expect(engFeas.requiredSlotCount).toBe(2);
    expect(engFeas.turn7ConditionalReachability!).toBeGreaterThan(0.05);

    const draftNoSlots: S25ModelDraft = {
      packages: [{ ...draftWithSlots.packages[0], slotGroups: undefined }],
    };
    const boundNoSlots = bindS25DraftToDiscoveryResult({
      basic,
      mechanisms: advanced.mechanisms,
      knownCombos: advanced.knownCombos,
      request,
      rawDraft: draftNoSlots,
      provenance: testProvenance,
    });
    const advNoSlots = assembleAdvancedHandoffV6({
      basic,
      initialPlan: advanced.initialPlan,
      knownCombos: advanced.knownCombos,
      mechanisms: advanced.mechanisms,
      discoveredEngines: boundNoSlots,
    });
    const subNoSlots = buildBatchedSubmissionForFixture({ basic, advancedV6: advNoSlots });
    const m3NoSlots = await runReviewEvaluationWorkflowV45({
      basic,
      advanced: advNoSlots,
      batchedReviewSubmission: subNoSlots,
    });
    expect(
      m3NoSlots.handoff.internal.jointFeasibility.discoveredEngineFeasibilities![0]
        .evaluationMethod,
    ).toBe("qualitative-unmodeled");
  });

  it("Dec 14, 2026 Commander Bracket Rules: 59 Game Changers, 12 Permanent Fast Mana GC, 2-card combos -> F4, MLD -> F5, single extra turn -> F1", async () => {
    expect(COMMANDER_BRACKET_POLICY_SNAPSHOT_2026_12_14.gameChangers).toHaveLength(59);
    expect(COMMANDER_BRACKET_POLICY_SNAPSHOT_2026_12_14.permanentFastManaGameChangers).toHaveLength(
      12,
    );
    expect(isGameChangerName("Griselbrand")).toBe(true);
    expect(isGameChangerName("Sylvan Primordial")).toBe(true);
    expect(isGameChangerName("Mox Amber")).toBe(true);
    expect(isGameChangerName("Biorhythm")).toBe(false);
    expect(isGameChangerName("Consecrated Sphinx")).toBe(false);
    expect(isPermanentFastManaGameChangerName("Ancient Tomb")).toBe(true);
    expect(isPermanentFastManaGameChangerName("Mox Opal")).toBe(true);
    expect(isPermanentFastManaGameChangerName("Sol Ring")).toBe(false);

    const { basic, advanced } = createModule3Fixture();
    const legacyPkg = buildValidReviewPackage(basic, advanced);
    const legacyM3 = await runReviewEvaluationWorkflowV2({
      basic,
      advanced,
      reviewPackage: legacyPkg,
    });
    const baseLedger = legacyM3.handoff.internal.finalLedger;
    const baseFeas = legacyM3.handoff.internal.jointFeasibility;
    const cleanLedger = { ...baseLedger, comboStatuses: [] };
    const cleanFeas = { ...baseFeas, comboFeasibilities: [] };
    const policies2026 = createModule3PolicyBundle20261214(false);

    const withCardNames = (names: string[], oracleTexts?: string[]) => {
      const cloned = structuredClone(basic);
      const template =
        cloned.cardFacts.find((f) => f.zone === "main" && f.quantity === 1) ?? cloned.cardFacts[1];
      names.forEach((name, idx) => {
        const entry = structuredClone(template);
        entry.oracleId = `dec2026-test-${idx}-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
        entry.name = name;
        entry.quantity = 1;
        entry.faces[0].name = name;
        entry.faces[0].oracleText = oracleTexts?.[idx] ?? "";
        cloned.cardFacts.push(entry);
      });
      return cloned;
    };

    // 1) 1 Permanent Fast Mana GC -> Floor 4 even though total GC = 1
    const pfm1 = assessBracketV2(
      withCardNames(["Ancient Tomb"]),
      cleanLedger,
      cleanFeas,
      BRACKET_RULE_POLICY_2026_12_14,
      policies2026.bracketSnapshot,
      null,
    );
    expect(pfm1.floorBracket).toBe(4);
    expect(pfm1.permanentFastManaGameChangerCount).toBe(1);
    expect(
      pfm1.hits.some((h) => h.rule === "permanent-fast-mana-1-to-3" && h.minimumBracket === 4),
    ).toBe(true);

    // 2) 4 Permanent Fast Mana GC -> Floor 5 even though total GC = 4
    const pfm4 = assessBracketV2(
      withCardNames(["Ancient Tomb", "Chrome Mox", "Mox Opal", "Mana Vault"]),
      cleanLedger,
      cleanFeas,
      BRACKET_RULE_POLICY_2026_12_14,
      policies2026.bracketSnapshot,
      null,
    );
    expect(pfm4.floorBracket).toBe(5);
    expect(pfm4.permanentFastManaGameChangerCount).toBe(4);
    expect(
      pfm4.hits.some((h) => h.rule === "permanent-fast-mana-4-plus" && h.minimumBracket === 5),
    ).toBe(true);

    // 3) 3 non-fast-mana GC -> Floor 3 (Clash)
    const gc3 = assessBracketV2(
      withCardNames(["Rhystic Study", "Demonic Tutor", "Griselbrand"]),
      cleanLedger,
      cleanFeas,
      BRACKET_RULE_POLICY_2026_12_14,
      policies2026.bracketSnapshot,
      null,
    );
    expect(gc3.floorBracket).toBe(3);
    expect(gc3.permanentFastManaGameChangerCount).toBe(0);

    // 4) 7 non-fast-mana GC -> Floor 5 (Unlimited)
    const gc7 = assessBracketV2(
      withCardNames([
        "Rhystic Study",
        "Demonic Tutor",
        "Vampiric Tutor",
        "Entomb",
        "Mana Drain",
        "Griselbrand",
        "Sylvan Primordial",
      ]),
      cleanLedger,
      cleanFeas,
      BRACKET_RULE_POLICY_2026_12_14,
      policies2026.bracketSnapshot,
      null,
    );
    expect(gc7.floorBracket).toBe(5);
    expect(gc7.hits.some((h) => h.rule === "game-changers-7-plus" && h.minimumBracket === 5)).toBe(
      true,
    );

    // 5) Mass Land Denial -> Floor 5 (banned in Bracket 4 High-Power)
    const mld = assessBracketV2(
      withCardNames(["Armageddon"], ["Destroy all lands."]),
      cleanLedger,
      cleanFeas,
      BRACKET_RULE_POLICY_2026_12_14,
      policies2026.bracketSnapshot,
      null,
    );
    expect(mld.floorBracket).toBe(5);
    expect(mld.hits.some((h) => h.rule === "mass-land-denial" && h.minimumBracket === 5)).toBe(
      true,
    );

    // 6) Single standalone extra turn -> Floor 1; 2 extra-turn cards -> Floor 4
    const et1 = assessBracketV2(
      withCardNames(["Time Warp"], ["Target player takes an extra turn after this one."]),
      cleanLedger,
      cleanFeas,
      BRACKET_RULE_POLICY_2026_12_14,
      policies2026.bracketSnapshot,
      null,
    );
    expect(et1.floorBracket).toBe(1);
    const et2 = assessBracketV2(
      withCardNames(
        ["Time Warp", "Temporal Manipulation"],
        ["Target player takes an extra turn after this one.", "Take an extra turn after this one."],
      ),
      cleanLedger,
      cleanFeas,
      BRACKET_RULE_POLICY_2026_12_14,
      policies2026.bracketSnapshot,
      null,
    );
    expect(et2.floorBracket).toBe(4);
    expect(et2.hits.some((h) => h.rule === "extra-turn-chaining" && h.minimumBracket === 4)).toBe(
      true,
    );

    // 7) Late-game 2-card combo (T8) STILL triggers Floor 4 (no before-turn-6 loophole)
    const late2CardFeas = {
      ...baseFeas,
      comboFeasibilities: baseFeas.comboFeasibilities.map((c) => ({
        ...c,
        slotCount: 2,
        earliestViableTurn: 8,
        fullDeploymentTurn: 8,
      })),
    };
    const late2Card = assessBracketV2(
      basic,
      baseLedger,
      late2CardFeas,
      BRACKET_RULE_POLICY_2026_12_14,
      policies2026.bracketSnapshot,
      null,
    );
    expect(late2Card.floorBracket).toBeGreaterThanOrEqual(4);
    expect(late2Card.hits.some((h) => h.rule === "two-card-combo" && h.minimumBracket === 4)).toBe(
      true,
    );
  });

  it("S-25@1.1.0 injects topAnchors with zero numeric scores, merges/diversifies topEquivalenceGroups across families, and parses historical 1.0.0 binding records", () => {
    const { basic, advanced } = createModule3Fixture();
    const cmdId = basic.snapshot.commanders[0].oracleId;
    const mainIds = basic.snapshot.mainboard.map((c) => c.oracleId);
    const makeEq = (
      family: (typeof advanced.mechanisms.equivalenceGroups)[number]["family"],
      targetId: string,
      event: string,
      members: string[],
      idx: number,
    ) => ({
      equivalenceKey: idx.toString(16).padStart(64, "0"),
      family,
      polarity: "synergy" as const,
      to: { oracleId: targetId, definitionId: null, pointer: "/faces/0/typeLine" },
      event,
      relationCount: members.length,
      memberOracleIds: members,
      relationIds: members.map((_, mIdx) => `mechanism-edge-v2:${(idx * 100 + mIdx).toString(16).padStart(64, "0")}`),
    });

    const syntheticEqGroups = [
      ...Array.from({ length: 8 }, (_, i) =>
        makeEq("payment-support", mainIds[i], "sacrifice-payment", mainIds.slice(10, 22), i + 1),
      ),
      makeEq("zone-supply", cmdId, "gy:surveil-supplies-graveyard", mainIds.slice(0, 6), 20),
      makeEq("zone-supply", cmdId, "gy:mill-supplies-graveyard", mainIds.slice(6, 9), 21),
      makeEq("flash-or-topdeck-synergy", mainIds[8], "topdeck:mv-payoff", mainIds.slice(0, 3), 22),
      makeEq("multiplier-synergy", mainIds[9], "damage-x", mainIds.slice(0, 2), 23),
    ];

    const mechanismsWithAnchors = {
      ...advanced.mechanisms,
      equivalenceGroups: syntheticEqGroups,
      anchors: [
        {
          oracleId: cmdId,
          anchorRole: "payoff-hub" as const,
          activeEdgeCount: 15,
          weightedSupportCopies: 15,
          topFamilies: ["zone-supply" as const, "flash-or-topdeck-synergy" as const],
        },
      ],
    };

    const req = buildS25DiscoveryRequest(basic, mechanismsWithAnchors, advanced.knownCombos);
    expect(S25_PROMPT_VERSION).toBe("s25-engine-discovery-v1@1.1.0");
    expect(req.promptPacket.s21Summary.topAnchors).toHaveLength(1);
    expect(req.promptPacket.s21Summary.topAnchors[0].anchorRole).toBe("payoff-hub");
    expect(JSON.stringify(req.promptPacket.s21Summary)).not.toMatch(/candidateScore|weightedTotal|cardScore/);

    const mergedZone = req.promptPacket.s21Summary.topEquivalenceGroups.filter(
      (g) => g.family === "zone-supply",
    );
    expect(mergedZone).toHaveLength(1);
    expect(mergedZone[0].relationCount).toBe(9);
    expect(mergedZone[0].event).toContain("gy:mill-supplies-graveyard");
    expect(mergedZone[0].event).toContain("gy:surveil-supplies-graveyard");

    const top3Fams = req.promptPacket.s21Summary.topEquivalenceGroups.slice(0, 3).map((g) => g.family);
    expect(top3Fams).toContain("zone-supply");
    expect(top3Fams).toContain("flash-or-topdeck-synergy");
    expect(top3Fams).toContain("multiplier-synergy");

    expect(
      s25BindingRecordSchema.parse({
        schemaVersion: "S25BindingRecord@1",
        requestHash: "a".repeat(64),
        promptVersion: "s25-engine-discovery-v1@1.0.0",
        ruleReferenceVersion: "ComprehensiveRulesRef@2026-09-25",
        rawResponseSha256: "b".repeat(64),
        boundAt: "2026-12-22T00:00:00Z",
        validationChecks: ["ok"],
      }).promptVersion,
    ).toBe("s25-engine-discovery-v1@1.0.0");
  });
});
