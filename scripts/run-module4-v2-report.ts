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
  onlineReviewPackageV2Schema,
  runCurrentReviewEvaluationWorkflow,
} from "@/modules/deck-analysis/03-review-and-evaluation";
import {
  runReportAndAssistantPackageWorkflowV2,
  runCurrentReportAndAssistantPackageWorkflow,
  verifyAssistantPackUnlock,
} from "@/modules/deck-analysis/04-report";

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

function decodePayload(payloads: Record<string, unknown>, value: unknown): unknown {
  if (typeof value !== "string") return value;
  const entry = payloads[value];
  if (!entry || typeof entry !== "object") return value;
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

  let basic: BasicAnalysisHandoffV7;
  let advanced: AdvancedAnalysisHandoffV4;
  let reviewHandoff;
  let outPrefix: string;

  if (mode === "--case") {
    const caseId = args[1] as CaseConfig["caseId"];
    const reviewPackagePath = args[2];
    outPrefix = args[3];
    if (!CASES[caseId] || !reviewPackagePath || !outPrefix) {
      throw new Error("Usage: --case <enduring-enchantments-cmm|nine-fingers-keene> <a31-review.json> <output-prefix>");
    }
    const upstream = loadFrozenCaseAsV2(caseId);
    basic = upstream.basic;
    advanced = upstream.advanced;
    const reviewPackage = onlineReviewPackageV2Schema.parse(JSON.parse(readFileSync(resolve(reviewPackagePath), "utf8")));
    reviewHandoff = (await runCurrentReviewEvaluationWorkflow({ basic, advanced, reviewPackage })).handoff;
  } else if (mode === "--from-files") {
    const basicPath = args[1];
    const advancedPath = args[2];
    const reviewHandoffPath = args[3];
    outPrefix = args[4];
    if (!basicPath || !advancedPath || !reviewHandoffPath || !outPrefix) {
      throw new Error("Usage: --from-files <basic.json> <advanced.json> <m3-handoff.json> <output-prefix>");
    }
    const rawBasic = JSON.parse(readFileSync(resolve(basicPath), "utf8"));
    basic = rawBasic.basic ?? rawBasic;
    advanced = JSON.parse(readFileSync(resolve(advancedPath), "utf8"));
    const rawM3 = JSON.parse(readFileSync(resolve(reviewHandoffPath), "utf8"));
    reviewHandoff = rawM3.handoff ?? rawM3;
  } else {
    throw new Error("Unknown mode. Use --case or --from-files.");
  }

  const reportWorkflow = ["43.0.0", "44.0.0"].includes(reviewHandoff.publicSummary.versions.workflowVersion)
    ? runCurrentReportAndAssistantPackageWorkflow : runReportAndAssistantPackageWorkflowV2;
  const { handoff, executionOrder } = await reportWorkflow({
    basic,
    advanced,
    reviewHandoff,
  });

  const unlockSame = verifyAssistantPackUnlock(handoff.assistantPack, basic.snapshot.contentHash);
  const unlockStale = verifyAssistantPackUnlock(handoff.assistantPack, "0".repeat(64));
  if (!unlockSame.unlocked || unlockStale.unlocked) {
    throw new Error("Assistant unlock guard self-check failed.");
  }

  const absPrefix = resolve(outPrefix);
  mkdirSync(dirname(absPrefix), { recursive: true });
  writeFileSync(`${absPrefix}.report.json`, JSON.stringify(handoff.report, null, 2), "utf8");
  writeFileSync(`${absPrefix}.report.md`, handoff.reportMarkdown, "utf8");
  writeFileSync(`${absPrefix}.assistant-pack.json`, JSON.stringify(handoff.assistantPack, null, 2), "utf8");

  console.log(JSON.stringify({
    deckName: handoff.report.deckOverview.deckName,
    executionOrder,
    privacyVerifiedZeroLeaks: handoff.privacyVerifiedZeroLeaks,
    reportHash: handoff.reportHash,
    assistantPackHash: handoff.assistantPackHash,
    rule0Headline: handoff.report.rule0Brief.headline,
    bracketLevers: handoff.report.assessments.bracket.adjustmentLevers.map((l) => l.summary),
    confirmedCombos: handoff.report.mechanismsAndCombos.confirmedCombos.length,
    excludedCombos: handoff.report.mechanismsAndCombos.infeasibleOrExcludedCombos.length,
    rosterCards: handoff.assistantPack.deckRoster.length,
    unlockCheckSameSnapshot: unlockSame.unlocked,
    unlockCheckStaleSnapshot: unlockStale.unlocked,
  }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
