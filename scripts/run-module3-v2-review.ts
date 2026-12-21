import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import type { CommanderPolicy, ResolvedDeckDraft, ResolvedDeckSnapshot } from "@/lib/workflow/contracts";
import { buildBasicAnalysisV2, type BasicAnalysisHandoffV7 } from "@/modules/deck-analysis/01-basic-analysis/basic-v2";
import type { IntrinsicCapabilitySet } from "@/modules/deck-analysis/01-basic-analysis/contracts";
import { buildMechanismsV2 } from "@/modules/deck-analysis/02-advanced-analysis/synergies/mechanism-engine-v2";
import { assembleInitialPlanV2 } from "@/modules/deck-analysis/02-advanced-analysis/initial-plan/plan-v2";
import {
  comboCandidateV3Schema,
  d13RetrievalV3ResultSchema,
  groupComboRoutesV2,
  valueComboAssessmentV2,
  type ComboAssessmentV2Input,
} from "@/modules/deck-analysis/02-advanced-analysis/combos/combo-v2";
import type { ComboOutlet } from "@/modules/deck-analysis/02-advanced-analysis/combos/fixed-combos";
import {
  advancedAnalysisHandoffV4Schema,
  linkAdvancedCardScoresV2,
  type AdvancedAnalysisHandoffV4,
} from "@/modules/deck-analysis/02-advanced-analysis/workflow-v2";
import {
  FORBIDDEN_PUBLIC_SUMMARY_KEYS,
  assertPlayerSafeProjection,
  buildA31ReviewRequestPacket,
  onlineReviewPackageV2Schema,
  runCurrentReviewEvaluationWorkflow,
} from "@/modules/deck-analysis/03-review-and-evaluation";

type CaseConfig = {
  caseId: "enduring-enchantments-cmm" | "nine-fingers-keene";
  basicPath: string;
  advancedPath: string;
};

const CASES: Record<CaseConfig["caseId"], CaseConfig> = {
  "enduring-enchantments-cmm": {
    caseId: "enduring-enchantments-cmm",
    basicPath: ".runtime/analysis-v2/basic-card-scores-20261123/enduring-scored-evidence.json",
    advancedPath: ".runtime/analysis-v2/advanced-card-scores-guarded-20261123/enduring-retained-replay.json",
  },
  "nine-fingers-keene": {
    caseId: "nine-fingers-keene",
    basicPath: ".runtime/analysis-v2/basic-card-scores-20261123/keene-scored-evidence.json",
    advancedPath: ".runtime/analysis-v2/advanced-card-scores-guarded-20261123/keene-final.json",
  },
};

function snapshotToDraft(snapshot: ResolvedDeckSnapshot): ResolvedDeckDraft {
  const stripZone = <T extends ResolvedDeckSnapshot["commanders"][number]>(card: T) => {
    const rest = { ...card };
    delete (rest as { zone?: unknown }).zone;
    return rest as Omit<T, "zone">;
  };
  return {
    name: snapshot.name,
    commanders: snapshot.commanders.map(stripZone),
    mainboard: snapshot.mainboard.map(stripZone),
    unresolvedCardNames: [],
    ambiguousCardNames: [],
    source: snapshot.source,
  };
}

function decodePayload(payloads: Readonly<Record<string, unknown>>, entryOrHash: unknown): unknown {
  const entry = typeof entryOrHash === "string" && Object.hasOwn(payloads, entryOrHash)
    ? payloads[entryOrHash]
    : entryOrHash;
  if (!entry || typeof entry !== "object") return entry;
  const obj = entry as Record<string, unknown>;
  if (obj.kind === "value") return obj.value;
  if (obj.kind === "fields" && obj.fields && typeof obj.fields === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj.fields as Record<string, unknown>)) {
      out[k] = decodePayload(payloads, v);
    }
    return out;
  }
  if (obj.kind === "items" && Array.isArray(obj.items)) {
    return obj.items.map((item) => decodePayload(payloads, item));
  }
  return entry;
}

function loadFrozenCaseAsV2(caseId: CaseConfig["caseId"]): {
  basic: BasicAnalysisHandoffV7;
  advanced: AdvancedAnalysisHandoffV4;
} {
  const cfg = CASES[caseId];
  const basicEvidence = JSON.parse(readFileSync(resolve(cfg.basicPath), "utf8")) as {
    nodeEvidence: {
      nodes: Array<{ nodeId: string; parsedInput?: Record<string, string> }>;
      payloads: Record<string, unknown>;
    };
    handoff: {
      snapshot: ResolvedDeckSnapshot;
      intrinsicCapabilities: IntrinsicCapabilitySet;
      cardScores?: BasicAnalysisHandoffV7["cardScores"];
    };
    selection: {
      commanderPolicy: CommanderPolicy;
      evaluatedAt: string;
    };
  };

  const advEvidence = JSON.parse(readFileSync(resolve(cfg.advancedPath), "utf8")) as {
    handoff: {
      initialPlan: {
        phases: Array<{
          phase: "opening" | "development" | "conversion" | "closing";
          description: string;
          evidence: Array<{ oracleId: string; definitionId: string; pointer: string }>;
        }>;
        paths: Array<{
          description: string;
          commanderDependence: "required" | "helps" | "independent";
          requiredZones: string[];
          actions: string[];
          interruptions: string[];
          recovery: string;
          reviewQuestions: string[];
          evidence: Array<{ oracleId: string; definitionId: string; pointer: string }>;
        }>;
      };
      knownCombos: {
        candidates: Array<Record<string, unknown> & {
          candidateId: string;
          components: Array<{ oracleId: string }>;
        }>;
        reviews?: Array<{
          candidateId: string;
          verdict: "supported" | "rejected" | "unresolved";
          gaps?: string[];
          outlets?: ComboOutlet[];
          netResource?: Array<{ resource: string; direction: string }>;
          steps?: Array<{ kind?: string }>;
        }>;
      };
    };
  };

  const snapshot = basicEvidence.handoff.snapshot;
  const draft = snapshotToDraft(snapshot);
  const b02Node = basicEvidence.nodeEvidence.nodes.find((n) => n.nodeId === "B-02");
  const depHash = b02Node?.parsedInput?.semanticDependenciesBySource;
  const semanticDependenciesBySource = (depHash
    ? decodePayload(basicEvidence.nodeEvidence.payloads, depHash)
    : {}) as Record<string, unknown>;

  const basic = buildBasicAnalysisV2({
    draft,
    snapshot,
    commanderPolicy: basicEvidence.selection.commanderPolicy,
    evaluatedAt: basicEvidence.selection.evaluatedAt,
    extractorVersion: "1.2.0",
    intrinsicCapabilities: basicEvidence.handoff.intrinsicCapabilities,
    semanticDependenciesBySource,
    manaModel: "producer-aware",
    cardScores: basicEvidence.handoff.cardScores,
  });

  const mechanisms = buildMechanismsV2(basic);

  // Lift frozen V1 InitialPlanCandidates into strict InitialPlanCandidates@2.
  const initialPlanRaw = {
    schemaVersion: "InitialPlanResponse@2" as const,
    phases: advEvidence.handoff.initialPlan.phases.map((p) => ({
      phase: p.phase,
      description: p.description,
      evidence: p.evidence.map(({ oracleId, definitionId, pointer }) => ({ oracleId, definitionId, pointer })),
    })),
    paths: advEvidence.handoff.initialPlan.paths.map((p) => ({
      description: p.description,
      commanderDependence: p.commanderDependence,
      requiredZones: p.requiredZones,
      actions: p.actions,
      interruptions: p.interruptions,
      recovery: p.recovery,
      reviewQuestions: p.reviewQuestions,
      evidence: p.evidence.map(({ oracleId, definitionId, pointer }) => ({ oracleId, definitionId, pointer })),
    })),
  };
  const initialPlan = assembleInitialPlanV2(basic, initialPlanRaw);

  // Lift frozen V1 ComboCandidate@2 into strict D13ComboRetrievalV3@1.
  const candidatesV3 = advEvidence.handoff.knownCombos.candidates.map((cand) =>
    comboCandidateV3Schema.parse({
      ...cand,
      schemaVersion: "ComboCandidate@3",
      templateBindings: [],
    }),
  );
  const retrieval = d13RetrievalV3ResultSchema.parse({
    schemaVersion: "D13ComboRetrievalV3@1",
    nodeVersion: "2.2.0",
    deckSnapshotHash: snapshot.contentHash,
    candidates: candidatesV3,
    excludedTemplates: [],
  });

  const reviews = advEvidence.handoff.knownCombos.reviews ?? [];
  const valuedCombos = candidatesV3.map((cand) => {
    const rev = reviews.find((r) => r.candidateId === cand.candidateId);
    const input: ComboAssessmentV2Input = {
      candidateId: cand.candidateId,
      verdict: rev?.verdict ?? "unresolved",
      gaps: rev?.gaps ?? ["External combo prerequisites require deck-level Module 3 check."],
      outlets: rev?.outlets && rev.outlets.length > 0
        ? rev.outlets
        : [{
            kind: "repeatable-resource",
            stepKeys: ["step-1"],
            resource: "mana",
            netPerCycle: 1,
          }],
      components: cand.components.map((c) => c.oracleId),
      stepKinds: (rev?.steps ?? []).map((s) => s.kind ?? "loop-step"),
      netResourceDirections: rev?.netResource ?? [{ resource: "mana", direction: "positive" }],
    };
    return valueComboAssessmentV2(input);
  });

  const routeGroups = groupComboRoutesV2(valuedCombos);
  const assessments = valuedCombos.map(({ candidateId, verdict, gaps, baseValue, conditionalBaseValue, gapSeverity }) => ({
    candidateId,
    verdict,
    gaps,
    baseValue,
    conditionalBaseValue,
    gapSeverity,
  }));

  const cardScoreLinks = basic.cardScores
    ? linkAdvancedCardScoresV2(basic, {
        initialPlan,
        retrieval,
        assessments,
        routes: routeGroups.routes,
        mechanisms,
      })
    : undefined;

  const advanced = advancedAnalysisHandoffV4Schema.parse({
    schemaVersion: "AdvancedAnalysisHandoff@4",
    visibility: "internal",
    snapshotHash: snapshot.contentHash,
    basicHandoffHash: hash(basic),
    initialPlan,
    knownCombos: {
      retrieval,
      assessments,
      routeGroups,
    },
    mechanisms,
    ...(basic.cardScores ? { cardScores: basic.cardScores } : {}),
    ...(cardScoreLinks ? { cardScoreLinks } : {}),
  });

  return { basic, advanced };
}

async function main() {
  const args = process.argv.slice(2);
  const mode = args[0];
  const caseId = args[1] as CaseConfig["caseId"];

  if (!caseId || !Object.hasOwn(CASES, caseId)) {
    throw new Error(`Usage: --export-packet <caseId> <outJson> | --run <caseId> <reviewPkgJson> [outJson]\nValid caseIds: ${Object.keys(CASES).join(", ")}`);
  }

  const { basic, advanced } = loadFrozenCaseAsV2(caseId);

  if (mode === "--export-packet") {
    const outPath = resolve(args[2]);
    const packet = buildA31ReviewRequestPacket(basic, advanced);
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, JSON.stringify(packet, null, 2), "utf8");
    console.log(JSON.stringify({
      action: "exported-a31-packet",
      caseId,
      deckName: packet.deckName,
      requestPacketHash: packet.requestPacketHash,
      catalogHash: packet.catalog.catalogHash,
      itemCount: packet.catalog.items.length,
      itemsByKind: packet.catalog.items.reduce<Record<string, number>>((acc, item) => {
        acc[item.kind] = (acc[item.kind] ?? 0) + 1;
        return acc;
      }, {}),
      outPath,
    }, null, 2));
    return;
  }

  if (mode === "--run") {
    const reviewPkgPath = resolve(args[2]);
    const outPath = args[3] ? resolve(args[3]) : null;
    const reviewPackage = onlineReviewPackageV2Schema.parse(JSON.parse(readFileSync(reviewPkgPath, "utf8")));
    const { handoff, executionOrder } = await runCurrentReviewEvaluationWorkflow({
      basic,
      advanced,
      reviewPackage,
    });

    // Double-check strict player-safe projection on serialized JSON.
    assertPlayerSafeProjection(handoff.publicSummary);
    const publicJson = JSON.stringify(handoff.publicSummary);
    const leakedKeys = [...FORBIDDEN_PUBLIC_SUMMARY_KEYS].filter((k) => publicJson.includes(`"${k}"`));
    if (leakedKeys.length > 0) {
      throw new Error(`Privacy check failed! Leaked keys: ${leakedKeys.join(", ")}`);
    }

    const report = {
      caseId,
      deckName: handoff.publicSummary.deckName,
      executionOrder,
      privacyVerifiedZeroLeaks: true,
      reviewSummary: handoff.internal.reviewResult.summary,
      reviewProvenance: handoff.internal.reviewResult.provenance,
      ledgerCounts: {
        accepted: handoff.internal.finalLedger.acceptedItemIds.length,
        rejected: handoff.internal.finalLedger.rejectedItemIds.length,
        unresolved: handoff.internal.finalLedger.unresolvedItemIds.length,
        acceptedPaths: handoff.internal.finalLedger.finalPlan.acceptedPathCount,
      },
      feasibility: {
        planSpeedTier: handoff.internal.jointFeasibility.planSpeedTier,
        commanderFragilityOverall: handoff.internal.jointFeasibility.commanderFragilityOverall,
        unsupportedMechanismRatio: handoff.internal.jointFeasibility.unsupportedMechanismRatio,
        pathTurn7Probs: handoff.internal.jointFeasibility.pathFeasibilities.map((p) => ({
          id: p.targetId.slice(-12),
          status: p.status,
          earliestTurn: p.earliestViableTurn,
          typicalTurn: p.typicalViableTurn,
          t7: p.turn7JointProbability,
          cmdFragility: p.commanderTaxImpact.fragilityScore,
          finiteCheckDelta: p.finiteCrossCheck.absoluteDelta,
        })),
        comboFeasibilities: handoff.internal.jointFeasibility.comboFeasibilities.map((c) => ({
          id: c.targetId,
          status: c.status,
          earliestTurn: c.earliestViableTurn,
          typicalTurn: c.typicalViableTurn,
          t7: c.turn7JointProbability,
          t10: c.turn10JointProbability,
        })),
        diagnosticsCount: handoff.internal.jointFeasibility.diagnostics.length,
        diagnostics: handoff.internal.jointFeasibility.diagnostics.map((d) => `[${d.severity}] ${d.category}: ${d.title}`),
      },
      attributionTotals: handoff.internal.featureVector.attribution.totals,
      powerAssessment: handoff.publicSummary.powerAssessment,
      powerModeInternal: handoff.internal.powerEstimate.mode,
      bracketAssessment: handoff.publicSummary.bracketAssessment,
      evidenceConfidence: handoff.publicSummary.evidenceConfidence,
      maxPowerPerturbationShift: handoff.internal.evidenceConfidence.maxPowerShift,
    };

    if (outPath) {
      mkdirSync(dirname(outPath), { recursive: true });
      writeFileSync(outPath, JSON.stringify({ report, publicSummary: handoff.publicSummary }, null, 2), "utf8");
    }
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  throw new Error(`Unknown mode "${mode}". Use --export-packet or --run.`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exit(1);
});
