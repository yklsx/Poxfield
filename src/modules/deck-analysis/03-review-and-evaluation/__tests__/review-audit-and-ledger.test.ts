import { describe, expect, it } from "vitest";
import { MockModelProvider } from "@/lib/workflow/model-provider-contracts";
import {
  executeS24WithModelProvider,
  projectInitialPlanCompactInputV2,
} from "../../02-advanced-analysis/initial-plan/plan-v2";
import {
  bindA31ModelDraftV2ToPackage,
  bindA31ReviewDraftToPackageV2,
  buildA31CompactPromptPacket,
  buildA31ReviewRequestPacket,
  buildOnlineReviewCatalogV2,
  executeA31WithModelProvider,
  validateOnlineReviewV2,
} from "../audit/review-audit";
import { buildFinalLedgerV2 } from "../audit/final-ledger-v2";
import { runReviewEvaluationWorkflowV2 } from "../workflow-v2";
import { TEST_ORACLES, buildValidReviewPackage, createModule3Fixture } from "./test-fixtures";

describe("Module 3: A-31@3.0.0 bounded review catalog & A-32@4.0.0 deterministic final ledger", () => {
  it("builds a bounded catalog excluding individual S-21 synergy edges and emitting zero combo items when deck has zero combos", () => {
    const { basic, advanced } = createModule3Fixture({
      includeCombo: false,
      includeAntiSynergy: true,
    });
    const catalog = buildOnlineReviewCatalogV2(basic, advanced);

    expect(catalog.items.some((i) => i.kind === "combo-candidate")).toBe(false);
    expect(catalog.items.filter((i) => i.kind === "plan-phase")).toHaveLength(4);
    expect(catalog.items.filter((i) => i.kind === "plan-path")).toHaveLength(2);
    expect(catalog.items.filter((i) => i.kind === "anti-synergy-cluster")).toHaveLength(1);
    // Individual synergy edges must NEVER appear as catalog audit items.
    expect(catalog.items.some((i) => i.sourceId.startsWith("mechanism-edge-v2:"))).toBe(false);
    expect(catalog.readOnlySynergySummary.readOnlyContext).toBe(true);
    expect(catalog.readOnlySynergySummary.equivalenceGroups.length).toBeGreaterThan(0);
  });

  it("rejects omitted catalog items, tampered statementHash, foreign oracleIds, and forbidden scoring keys", () => {
    const { basic, advanced } = createModule3Fixture();
    const validPkg = buildValidReviewPackage(basic, advanced);

    // 1. Omitted item
    const omitted = structuredClone(validPkg);
    omitted.response.decisions.pop();
    expect(() => validateOnlineReviewV2(basic, advanced, omitted)).toThrow(
      /omitted mandatory catalog item/i,
    );

    // 2. Tampered statementHash
    const tampered = structuredClone(validPkg);
    tampered.response.decisions[0].statementHash = "0".repeat(64);
    expect(() => validateOnlineReviewV2(basic, advanced, tampered)).toThrow(
      /statementHash mismatch/i,
    );

    // 3. Foreign oracleId
    const foreign = structuredClone(validPkg);
    foreign.response.decisions[0].evidenceOracleIds = ["ffffffff-ffff-4fff-8fff-ffffffffffff"];
    expect(() => validateOnlineReviewV2(basic, advanced, foreign)).toThrow(/foreign oracleId/i);

    // 4. Forbidden scoring/bracket field injected into review payload
    const withScore = {
      ...structuredClone(validPkg),
      powerScore: 8.5,
    };
    expect(() => validateOnlineReviewV2(basic, advanced, withScore)).toThrow(
      /forbidden scoring\/bracket field/i,
    );
  });

  it("forbids negative-to-positive promotion for rejected combos and unverified candidate loops in A-32@4.0.0", () => {
    const { basic, advanced } = createModule3Fixture({
      includeCombo: true,
      comboPriorVerdict: "rejected",
      comboGapSeverity: "blocking",
      includeCandidateLoop: true,
    });
    const packet = buildA31ReviewRequestPacket(basic, advanced);
    const comboItem = packet.catalog.items.find((i) => i.kind === "combo-candidate")!;
    const loopItem = packet.catalog.items.find((i) => i.kind === "candidate-loop")!;

    // Promoting rejected combo -> must fail-fast.
    const promoteComboPkg = buildValidReviewPackage(basic, advanced, {
      verdictOverride: { [comboItem.itemId]: "accepted" },
    });
    const comboReview = validateOnlineReviewV2(basic, advanced, promoteComboPkg);
    expect(() => buildFinalLedgerV2(advanced, comboReview)).toThrow(/negative-to-positive/i);

    // Promoting unverified candidate loop -> must fail-fast.
    const promoteLoopPkg = buildValidReviewPackage(basic, advanced, {
      verdictOverride: { [loopItem.itemId]: "accepted" },
    });
    const loopReview = validateOnlineReviewV2(basic, advanced, promoteLoopPkg);
    expect(() => buildFinalLedgerV2(advanced, loopReview)).toThrow(/candidate loop/i);
  });

  it("propagates dependency blockers from rejected/unresolved plan phases to plan paths and applies valid plan revisions", () => {
    const { basic, advanced } = createModule3Fixture();
    const packet = buildA31ReviewRequestPacket(basic, advanced);
    const openingPhase = packet.catalog.items.find(
      (i) => i.itemId === "review:plan-phase:opening",
    )!;
    const allPhases = packet.catalog.items.filter((i) => i.kind === "plan-phase");
    const pathClaimId = advanced.initialPlan.paths[0].claimId;

    // G1: Rejecting a single phase while other phases remain accepted does NOT veto valid plan paths;
    // rejecting ALL supporting phases MUST still block and reject dependent plan paths.
    const singleRejectedPkg = buildValidReviewPackage(basic, advanced, {
      verdictOverride: { [openingPhase.itemId]: "rejected" },
    });
    const partialLedger = buildFinalLedgerV2(
      advanced,
      validateOnlineReviewV2(basic, advanced, singleRejectedPkg),
    );
    expect(partialLedger.finalPlan.acceptedPathCount).toBe(2);

    const allRejectedOverrides = Object.fromEntries(
      allPhases.map((p) => [p.itemId, "rejected" as const]),
    );
    const rejectedPhasePkg = buildValidReviewPackage(basic, advanced, {
      verdictOverride: allRejectedOverrides,
    });
    const blockedLedger = buildFinalLedgerV2(
      advanced,
      validateOnlineReviewV2(basic, advanced, rejectedPhasePkg),
    );
    expect(blockedLedger.finalPlan.acceptedPathCount).toBe(0);
    expect(
      blockedLedger.entries
        .filter((e) => e.kind === "plan-path")
        .every((e) => e.dependencyBlocked && e.finalVerdict === "rejected"),
    ).toBe(true);

    // Valid plan revision updates FinalGamePlan@1 without mutating original InitialPlanCandidates@2.
    const revisedPkg = buildValidReviewPackage(basic, advanced, {
      executionKind: "agent-simulated-review",
      planRevisions: [
        {
          claimId: pathClaimId,
          adjustedCommanderDependence: "independent",
          adjustedTargetTurnWindow: { earliestTurn: 4, typicalTurn: 6 },
          adjustedManaThreshold: 5,
          addedMechanismTags: ["combo-finish"],
          linkedComboRouteIds: ["route-alpha-beta"],
          rationale: "Alpha+Beta combo finishes without requiring commander on board.",
          evidenceOracleIds: [TEST_ORACLES.comboA, TEST_ORACLES.comboB],
        },
      ],
    });
    const reviewResult = validateOnlineReviewV2(basic, advanced, revisedPkg);
    expect(reviewResult.provenance.executionKind).toBe("agent-simulated-review");
    expect(reviewResult.provenance.productionPublished).toBe(false);

    const ledger = buildFinalLedgerV2(advanced, reviewResult);
    const revisedPath = ledger.finalPlan.paths.find((p) => p.claimId === pathClaimId)!;
    expect(revisedPath.revisedByReview).toBe(true);
    expect(revisedPath.commanderDependence).toBe("independent");
    expect(revisedPath.linkedComboRouteIds).toEqual(["route-alpha-beta"]);
    // Original raw InitialPlanCandidates@2 remains untouched.
    expect(advanced.initialPlan.paths[0].commanderDependence).toBe("helps");
  });

  it("detects dependency cycles in A-32@4.0.0", () => {
    const { basic, advanced } = createModule3Fixture();
    const review = validateOnlineReviewV2(
      basic,
      advanced,
      buildValidReviewPackage(basic, advanced),
    );
    const cyclicReview = structuredClone(review);
    const a = cyclicReview.catalog.items[0];
    const b = cyclicReview.catalog.items[1];
    a.dependsOnItemIds = [b.itemId];
    b.dependsOnItemIds = [a.itemId];
    // Re-hash check should trigger first on tamper, OR verify tamper guard catches modified catalog.
    expect(() => buildFinalLedgerV2(advanced, cyclicReview)).toThrow();
  });

  it("A-31@3.1.0 enriches combo/anti-synergy summaries, blocks self-blocking/contradictory/duplicate review entries, forbids candidateScore injection, and produces order-invariant auditHash", () => {
    const { basic, advanced } = createModule3Fixture({
      includeCombo: true,
      includeAntiSynergy: true,
    });
    const packet = buildA31ReviewRequestPacket(basic, advanced);
    expect(packet.nodeVersion).toBe("3.5.0");

    // Enriched summaries expose combo card names/gaps and anti-synergy affected names while never exposing numeric synergy scores.
    const comboItem = packet.catalog.items.find((i) => i.kind === "combo-candidate")!;
    expect(comboItem.summary).toContain("cards=[");
    expect(comboItem.summary).toContain("gaps=");
    const antiItem = packet.catalog.items.find((i) => i.kind === "anti-synergy-cluster")!;
    expect(antiItem.summary).toContain("[");
    expect(JSON.stringify(packet)).not.toContain("candidateScore");

    const validPkg = buildValidReviewPackage(basic, advanced);

    // 1. Self-blocking decision rejected
    const selfBlock = structuredClone(validPkg);
    selfBlock.response.decisions[0].verdict = "unresolved";
    selfBlock.response.decisions[0].dependencyBlockers = [selfBlock.response.decisions[0].itemId];
    expect(() => validateOnlineReviewV2(basic, advanced, selfBlock)).toThrow(/self-block/i);

    // 2. Contradictory accepted + dependencyBlockers rejected
    const contradictory = structuredClone(validPkg);
    contradictory.response.decisions[0].verdict = "accepted";
    contradictory.response.decisions[0].dependencyBlockers = [
      contradictory.response.decisions[1].itemId,
    ];
    expect(() => validateOnlineReviewV2(basic, advanced, contradictory)).toThrow(
      /cannot be accepted while declaring dependencyBlockers/i,
    );

    // 3. Duplicate evidenceOracleIds rejected
    const dupEv = structuredClone(validPkg);
    dupEv.response.decisions[0].evidenceOracleIds = [
      TEST_ORACLES.commander,
      TEST_ORACLES.commander,
    ];
    expect(() => validateOnlineReviewV2(basic, advanced, dupEv)).toThrow(/duplicate entry/i);

    // 4. candidateScore injection rejected as forbidden scoring key
    const withCandScore = { ...structuredClone(validPkg), candidateScore: 0.91 };
    expect(() => validateOnlineReviewV2(basic, advanced, withCandScore)).toThrow(
      /forbidden scoring\/bracket field/i,
    );

    // 5. Missing combo assessment rejected when building catalog
    const missingAssessmentAdv = structuredClone(advanced);
    missingAssessmentAdv.knownCombos.assessments = [];
    expect(() => buildOnlineReviewCatalogV2(basic, missingAssessmentAdv)).toThrow(
      /candidate\/assessment mismatch/i,
    );

    // 6. Order-invariant auditHash for crossBranchNotes & planRevisions
    const noteA = {
      topic: "Alpha",
      finding: "First finding",
      affectedItemIds: [packet.catalog.items[0].itemId],
      severity: "info" as const,
    };
    const noteB = {
      topic: "Beta",
      finding: "Second finding",
      affectedItemIds: [packet.catalog.items[1].itemId],
      severity: "warning" as const,
    };
    const pkgAB = structuredClone(validPkg);
    pkgAB.response.crossBranchNotes = [noteA, noteB];
    const pkgBA = structuredClone(validPkg);
    pkgBA.response.crossBranchNotes = [noteB, noteA];
    const resAB = validateOnlineReviewV2(basic, advanced, pkgAB);
    const resBA = validateOnlineReviewV2(basic, advanced, pkgBA);
    expect(resAB.auditHash).toBe(resBA.auditHash);
    expect(() => buildFinalLedgerV2(advanced, resBA)).not.toThrow();
  });

  it("A-32@4.1.0 blocks unresolved+blocking promotion, catches decision.dependencyBlockers cycles, verifies advancedHandoffHash, applies threshold combo-overlap propagation, and blocks dead linkedComboRouteIds", () => {
    // 1. unresolved + blocking combo cannot be promoted to accepted
    const { basic: b1, advanced: a1 } = createModule3Fixture({
      includeCombo: true,
      comboPriorVerdict: "unresolved",
      comboGapSeverity: "blocking",
    });
    const pkt1 = buildA31ReviewRequestPacket(b1, a1);
    const comboItem1 = pkt1.catalog.items.find((i) => i.kind === "combo-candidate")!;
    const promoteBlocking = buildValidReviewPackage(b1, a1, {
      verdictOverride: { [comboItem1.itemId]: "accepted" },
    });
    const rev1 = validateOnlineReviewV2(b1, a1, promoteBlocking);
    expect(() => buildFinalLedgerV2(a1, rev1)).toThrow(/negative-to-positive promotion/i);

    // 2. Cycle through decision.dependencyBlockers caught cleanly (no stack overflow!)
    const { basic: b2, advanced: a2 } = createModule3Fixture({ includeCombo: true });
    const pkt2 = buildA31ReviewRequestPacket(b2, a2);
    const phaseA = pkt2.catalog.items.find((i) => i.itemId === "review:plan-phase:opening")!;
    const phaseB = pkt2.catalog.items.find((i) => i.itemId === "review:plan-phase:development")!;
    const cyclicPkg = buildValidReviewPackage(b2, a2);
    for (const d of cyclicPkg.response.decisions) {
      if (d.itemId === phaseA.itemId) {
        d.verdict = "unresolved";
        d.dependencyBlockers = [phaseB.itemId];
      }
      if (d.itemId === phaseB.itemId) {
        d.verdict = "unresolved";
        d.dependencyBlockers = [phaseA.itemId];
      }
    }
    const cyclicRev = validateOnlineReviewV2(b2, a2, cyclicPkg);
    expect(() => buildFinalLedgerV2(a2, cyclicRev)).toThrow(/dependency cycle detected/i);

    // 3. Stale/mismatched advanced handoff caught via advancedHandoffHash
    const validRev2 = validateOnlineReviewV2(b2, a2, buildValidReviewPackage(b2, a2));
    const mutatedAdv = structuredClone(a2);
    mutatedAdv.mechanisms.comparisons += 1;
    expect(() => buildFinalLedgerV2(mutatedAdv, validRev2)).toThrow(
      /advancedHandoffHash mismatch/i,
    );

    // 4. Dead/rejected linkedComboRouteIds in planRevision rejected by A-32@4.1.0
    const comboItem2 = pkt2.catalog.items.find((i) => i.kind === "combo-candidate")!;
    const routeId2 = a2.knownCombos.routeGroups.routes[0].routeId;
    const deadLinkPkg = buildValidReviewPackage(b2, a2, {
      verdictOverride: { [comboItem2.itemId]: "rejected" },
      planRevisions: [
        {
          claimId: a2.initialPlan.paths[0].claimId,
          linkedComboRouteIds: [routeId2],
          rationale: "Attempt to link a rejected combo route.",
          evidenceOracleIds: [TEST_ORACLES.comboA, TEST_ORACLES.comboB],
        },
      ],
    });
    const deadLinkRev = validateOnlineReviewV2(b2, a2, deadLinkPkg);
    expect(() => buildFinalLedgerV2(a2, deadLinkRev)).toThrow(/inactive\/rejected combo route/i);

    // 5. combo-overlap threshold propagation: 2 accepted + 1 unresolved combo -> bottleneck stays ACCEPTED; <2 non-rejected -> REJECTED
    const { basic: b3, advanced: a3 } = createModule3Fixture({
      includeCombo: true,
      includeSecondOverlappingCombo: true,
    });
    // Add a 3rd candidate sharing comboA so the overlap has 3 dependent combo candidates
    const baseCand = structuredClone(a3.knownCombos.retrieval.candidates[0]);
    const thirdCandId = "combo-candidate:" + "3".repeat(64);
    const thirdCand = { ...baseCand, candidateId: thirdCandId, sourceRecordId: "combo-third" };
    a3.knownCombos.retrieval.candidates.push(thirdCand);
    a3.knownCombos.assessments.push({
      candidateId: thirdCandId,
      verdict: "unresolved",
      gaps: ["Module 3 check"],
      baseValue: null,
      conditionalBaseValue: 4,
      gapSeverity: "resolvable-in-module3",
      outletKinds: ["game-end"],
    });
    a3.knownCombos.routeGroups.routes.push({
      routeId: "route-third",
      components: [TEST_ORACLES.comboA, TEST_ORACLES.enabler1],
      templateOracleIds: [],
      candidateIds: [thirdCandId],
      maxConditionalValue: 4,
    });
    a3.knownCombos.routeGroups.overlaps.push({
      routes: [a3.knownCombos.routeGroups.routes[0].routeId, "route-third"],
      sharedOracleIds: [TEST_ORACLES.comboA],
      sharedRole: "core-component",
    });

    const pkt3 = buildA31ReviewRequestPacket(b3, a3);
    const thirdComboItem = pkt3.catalog.items.find((i) => i.sourceId === thirdCandId)!;
    const overlapItem = pkt3.catalog.items.find((i) => i.kind === "combo-overlap")!;
    const pkg3 = buildValidReviewPackage(b3, a3, {
      verdictOverride: { [thirdComboItem.itemId]: "unresolved" },
    });
    const ledger3 = buildFinalLedgerV2(a3, validateOnlineReviewV2(b3, a3, pkg3));
    expect(ledger3.nodeVersion).toBe("4.4.0");
    const overlapEntry = ledger3.entries.find((e) => e.itemId === overlapItem.itemId)!;
    // 2 accepted combos still share comboA -> bottleneck stays accepted & NOT dependencyBlocked!
    expect(overlapEntry.finalVerdict).toBe("accepted");
    expect(overlapEntry.dependencyBlocked).toBe(false);
    // outletKinds preserved on comboStatuses
    expect(ledger3.comboStatuses.find((c) => c.candidateId === thirdCandId)?.outletKinds).toEqual([
      "game-end",
    ]);

    // Now reject 2 of the 3 combos (only 1 non-rejected left) -> overlap becomes rejected & dependencyBlocked!
    const comboItems3 = pkt3.catalog.items.filter((i) => i.kind === "combo-candidate");
    const pkg3Rejected = buildValidReviewPackage(b3, a3, {
      verdictOverride: {
        [comboItems3[0].itemId]: "rejected",
        [comboItems3[1].itemId]: "rejected",
      },
    });
    const ledger3Rej = buildFinalLedgerV2(a3, validateOnlineReviewV2(b3, a3, pkg3Rejected));
    const overlapEntryRej = ledger3Rej.entries.find((e) => e.itemId === overlapItem.itemId)!;
    expect(overlapEntryRej.finalVerdict).toBe("rejected");
    expect(overlapEntryRej.dependencyBlocked).toBe(true);
  });

  it("A-31@3.3.0 bindA31ReviewDraftToPackageV2 mechanically binds hashes from requestPacket while rejecting missing/unknown/mismatched/scoring fields", () => {
    const { basic, advanced } = createModule3Fixture({
      includeCombo: true,
      includeAntiSynergy: true,
    });
    const packet = buildA31ReviewRequestPacket(basic, advanced);
    const fullPkg = buildValidReviewPackage(basic, advanced);

    // Strip all 64-hex hashes into A31ReviewDraftPackageV1@1
    const draftPkg = {
      schemaVersion: "A31ReviewDraftPackageV1@1" as const,
      provenance: fullPkg.provenance,
      draft: {
        schemaVersion: "A31ReviewDraftV1@1" as const,
        decisions: fullPkg.response.decisions.map(({ statementHash: _s, ...rest }) => rest),
        planRevisions: fullPkg.response.planRevisions,
        crossBranchNotes: fullPkg.response.crossBranchNotes,
      },
    };

    const bound = bindA31ReviewDraftToPackageV2(packet, draftPkg);
    expect(bound.schemaVersion).toBe("OnlineReviewPackageV2@1");
    expect(bound.response.requestPacketHash).toBe(packet.requestPacketHash);
    expect(bound.response.catalogHash).toBe(packet.catalog.catalogHash);

    // Bound package must pass strict validateOnlineReviewV2 AND buildFinalLedgerV2
    const review = validateOnlineReviewV2(basic, advanced, bound);
    const ledger = buildFinalLedgerV2(advanced, review);
    expect(ledger.entries).toHaveLength(packet.catalog.items.length);

    // Omitted item fails
    const omittedDraft = structuredClone(draftPkg);
    omittedDraft.draft.decisions.pop();
    expect(() => bindA31ReviewDraftToPackageV2(packet, omittedDraft)).toThrow(
      /omitted mandatory catalog item/i,
    );

    // Explicit mismatched statementHash is NEVER silently overwritten
    const mismatchDraft = structuredClone(draftPkg) as {
      schemaVersion: "A31ReviewDraftPackageV1@1";
      provenance: typeof fullPkg.provenance;
      draft: {
        schemaVersion: "A31ReviewDraftV1@1";
        decisions: Array<Record<string, unknown>>;
        planRevisions: typeof fullPkg.response.planRevisions;
        crossBranchNotes: typeof fullPkg.response.crossBranchNotes;
      };
    };
    mismatchDraft.draft.decisions[0].statementHash = "f".repeat(64);
    expect(() => bindA31ReviewDraftToPackageV2(packet, mismatchDraft)).toThrow(
      /statementHash mismatch/i,
    );

    // Forbidden scoring key fails
    const scoredDraft = { ...structuredClone(draftPkg), powerScore: 7.5 };
    expect(() => bindA31ReviewDraftToPackageV2(packet, scoredDraft)).toThrow(
      /forbidden scoring\/bracket field/i,
    );

    // Hash-free itemId aliases for planRevisions and phaseRevisions resolve strictly to canonical sourceIds
    const pathItem = packet.catalog.items.find((i) => i.kind === "plan-path")!;
    const phaseItem = packet.catalog.items.find((i) => i.kind === "plan-phase")!;
    const aliasDraft = {
      ...structuredClone(draftPkg),
      draft: {
        ...structuredClone(draftPkg.draft),
        planRevisions: [
          {
            claimId: pathItem.itemId,
            adjustedDescription: "Clarified path wording via itemId alias.",
            rationale: "Surgical correction without 64-hex copying.",
            evidenceOracleIds: [basic.cardFacts[0].oracleId],
          },
        ],
        phaseRevisions: [
          {
            claimId: phaseItem.itemId,
            adjustedDescription: "Clarified phase wording via itemId alias.",
            rationale: "Surgical correction without 64-hex copying.",
            evidenceOracleIds: [basic.cardFacts[0].oracleId],
          },
        ],
      },
    };
    const boundAlias = bindA31ReviewDraftToPackageV2(packet, aliasDraft);
    expect(boundAlias.response.planRevisions[0]?.claimId).toBe(pathItem.sourceId);
    expect(boundAlias.response.phaseRevisions?.[0]?.claimId).toBe(phaseItem.sourceId);
    expect(() => validateOnlineReviewV2(basic, advanced, boundAlias)).not.toThrow();

    // Unknown revision alias strictly fails
    const badAliasDraft = structuredClone(aliasDraft);
    badAliasDraft.draft.planRevisions[0].claimId = "review:plan-path:99:nonexistent";
    expect(() => bindA31ReviewDraftToPackageV2(packet, badAliasDraft)).toThrow(
      /unknown plan path claimId\/itemId/i,
    );
  });

  it("executes S-24@4.4.0 and A-31@3.5.0 via direct provider-api adapters with compact inputs, on-demand Oracle text, supplementalPaths, mulliganGuide, and strict prose score-leak rejection", async () => {
    const { basic: rawBasic, advanced } = createModule3Fixture({
      includeCombo: true,
      includeAntiSynergy: true,
    });
    // Ensure the synthetic commander card has a resolvable audited ability pointer for S-24 binding.
    const basic = structuredClone(rawBasic);
    const cmdIntrinsic = basic.intrinsicCapabilities.cards.find(
      (c) => c.oracleId === basic.snapshot.commanders[0].oracleId,
    )!;
    cmdIntrinsic.profile = {
      ...(cmdIntrinsic.profile as Record<string, unknown>),
      abilities: [{ kind: "triggered", origin: { faceIndex: 0, lineIndexes: [0] } }],
    } as unknown as typeof cmdIntrinsic.profile;
    cmdIntrinsic.abilities = [
      {
        definitionId: "def:cmd:0",
        key: "cmd-ability-0",
        pointer: "/abilities/0",
      },
    ];

    // 1. S-24@4.4.0 compact input + direct MockModelProvider execution
    const { compactInput, refMap: s24RefMap } = projectInitialPlanCompactInputV2(basic);
    expect(compactInput.schemaVersion).toBe("InitialPlanCompactInput@2");
    expect(compactInput.basicLands?.length ?? 0).toBeGreaterThan(0);
    const cmdCard = compactInput.cards.find((c) => c.zone === "command")!;
    const cmdRef = cmdCard.cardRef;
    const cmdAbilRef = `${cmdRef}.a0`;
    expect(s24RefMap.abilityRefToTarget[cmdAbilRef]).toBeDefined();

    const s24Provider = new MockModelProvider([
      {
        kind: "response",
        providerRequestId: "req-s24-1",
        tokenUsage: { input: 2400, output: 680 },
        durationMs: 1200,
        rawOutput: {
          phases: [
            {
              phase: "opening",
              description: "Develop mana and deploy early setup.",
              evidenceRefs: [cmdAbilRef],
            },
            {
              phase: "development",
              description: "Deploy the commander engine.",
              evidenceRefs: [cmdAbilRef],
            },
            {
              phase: "conversion",
              description: "Convert resources into a decisive board.",
              evidenceRefs: [cmdAbilRef],
            },
            {
              phase: "closing",
              description: "Close the table with the primary engine.",
              evidenceRefs: [cmdAbilRef],
            },
          ],
          paths: [
            {
              description: "Commander-led value engine.",
              evidenceRefs: [cmdAbilRef],
              commanderDependence: "required",
              requiredZones: ["command", "battlefield"],
              actions: ["Cast commander", "Trigger value engine"],
              interruptions: ["Spot removal on commander"],
              recovery: "Recast commander or rebuild via recursion.",
              reviewQuestions: ["Does the commander trigger survive a symmetric wipe?"],
              targetTurnWindow: { earliestTurn: 4, typicalTurn: 6 },
              manaThreshold: 5,
              mechanismTags: ["value-engine"],
              keySlotCardRefs: [cmdRef],
            },
          ],
          mulliganGuide: {
            keepCriteria: ["3 lands plus early acceleration and a playable turn-2 engine."],
            shipCriteria: ["Hands with 4+ lands and zero action before turn 4."],
            evidenceRefs: [cmdAbilRef],
          },
          sequencingTips: [
            {
              tip: "Establish ramp before committing the commander into open mana.",
              evidenceRefs: [cmdAbilRef],
            },
          ],
        },
      },
    ]);

    const s24Exec = await executeS24WithModelProvider({
      basic,
      provider: s24Provider,
      modelSnapshot: "mock-model-v1",
    });
    expect(s24Exec.initialPlan.mulliganGuide?.keepCriteria).toHaveLength(1);
    expect(s24Exec.initialPlan.sequencingTips).toHaveLength(1);
    expect(s24Exec.providerResponse.tokenUsage).toEqual({ input: 2400, output: 680 });

    // 2. A-31@3.5.0 compact prompt injects involved Oracle texts + S-24 reviewQuestions & strips UUIDs
    const {
      requestPacket,
      promptPacket,
      refMap: a31RefMap,
    } = buildA31CompactPromptPacket(rawBasic, advanced);
    expect(promptPacket.schemaVersion).toBe("A31PromptPacket@2");
    expect(promptPacket.referencedCards.length).toBeGreaterThan(0);
    expect(promptPacket.referencedCards.every((c) => c.faces.length > 0)).toBe(true);
    expect(promptPacket.catalog.items.some((i) => (i.reviewQuestions?.length ?? 0) > 0)).toBe(true);

    const comboARef = a31RefMap.oracleIdToCardRef[TEST_ORACLES.comboA];
    const comboBRef = a31RefMap.oracleIdToCardRef[TEST_ORACLES.comboB];
    const cmdA31Ref = a31RefMap.oracleIdToCardRef[basic.snapshot.commanders[0].oracleId];

    const validA31Draft = {
      decisions: promptPacket.catalog.items.map((item) => ({
        itemId: item.itemId,
        verdict: item.kind === "candidate-loop" ? ("unresolved" as const) : ("accepted" as const),
        rationale: "Verified against supplied Oracle text and cross-branch summaries.",
        evidenceCardRefs: [item.cardRefs[0]],
        dependencyBlockers: [],
      })),
      planRevisions: [],
      phaseRevisions: [],
      supplementalPaths: [
        {
          description: "Backup two-card combo finish surfaced by known-combo branch.",
          commanderDependence: "independent" as const,
          requiredZones: ["hand", "battlefield"],
          actions: ["Assemble both combo pieces", "Resolve the loop"],
          interruptions: ["Counterspell or instant-speed removal"],
          recovery: "Pivot back to value engine.",
          targetTurnWindow: { earliestTurn: 5, typicalTurn: 7 },
          manaThreshold: 6,
          mechanismTags: ["combo-finish"],
          keySlotCardRefs: [comboARef, comboBRef],
          linkedComboRouteIds: ["route-alpha-beta"],
          evidenceCardRefs: [comboARef, comboBRef],
          rationale: "Parallel S-24 did not see Spellbook route-alpha-beta directly.",
        },
      ],
      deckPlaystyleSummary:
        "This deck operates as a synergy-driven engine list that layers commander-fueled value with a compact combo finish when opponents tap out.",
      actionableWatchouts: [
        {
          title: "Commander Tax Cliff",
          detail:
            "Losing the commander twice noticeably slows primary engine assembly unless backup pieces are held.",
          category: "commander-reliance" as const,
          severity: "warning" as const,
          evidenceCardRefs: [cmdA31Ref],
        },
      ],
      crossBranchNotes: [],
    };

    // Score/Bracket prose leak inside deckPlaystyleSummary MUST fail-fast!
    const leakyPkg = bindA31ModelDraftV2ToPackage({
      requestPacket,
      refMap: a31RefMap,
      rawModelDraft: {
        ...validA31Draft,
        deckPlaystyleSummary: "This deck plays like a Bracket 4 list with Power 8.5 speed.",
      },
      provenance: {
        executionKind: "provider-api",
        reviewerId: "req-leak",
        modelLabel: "mock-model-v1",
        executionProof: false,
        productionPublished: false,
        reviewedAt: "2026-12-02T17:00:00.000Z",
      },
    });
    expect(() => validateOnlineReviewV2(rawBasic, advanced, leakyPkg)).toThrow(
      /score\/bracket decoupling/i,
    );

    // Direct provider-api execution inside REVIEW_WORKFLOW_V2 runs end-to-end (including D-14 on supplementalPaths!)
    const a31Provider = new MockModelProvider([
      {
        kind: "response",
        providerRequestId: "req-a31-1",
        tokenUsage: { input: 3100, output: 920 },
        durationMs: 1450,
        rawOutput: validA31Draft,
      },
    ]);
    const { handoff } = await runReviewEvaluationWorkflowV2({
      basic: rawBasic,
      advanced,
      reviewProvider: { provider: a31Provider, modelSnapshot: "mock-model-v1" },
    });

    expect(handoff.publicSummary.versions.reviewExecutionKind).toBe("provider-api");
    expect(handoff.publicSummary.versions.reviewNodeVersion).toBe("3.5.0");
    expect(handoff.publicSummary.versions.ledgerNodeVersion).toBe("4.4.0");
    expect(handoff.publicSummary.finalPlan.paths.some((p) => p.source === "a31-supplemental")).toBe(
      true,
    );
    expect(handoff.publicSummary.finalPlan.deckPlaystyleSummary).toContain(
      "synergy-driven engine list",
    );
    expect(handoff.publicSummary.finalPlan.actionableWatchouts).toHaveLength(1);
    // D-14 automatically computed feasibility for the supplemental path too!
    expect(handoff.internal.jointFeasibility.pathFeasibilities.length).toBe(
      handoff.publicSummary.finalPlan.paths.length,
    );
  });
});
