import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { CommanderPolicy, ResolvedDeckDraft, ResolvedDeckSnapshot } from "@/lib/workflow/contracts";
import { buildBasicAnalysisV2, type BasicAnalysisHandoffV7 } from "@/modules/deck-analysis/01-basic-analysis/basic-v2";
import type { IntrinsicCapabilitySet } from "@/modules/deck-analysis/01-basic-analysis/contracts";
import { buildMechanismsV2 } from "@/modules/deck-analysis/02-advanced-analysis/synergies/mechanism-engine-v2";
import {
  ForgeCatalogStore,
  resolveDefaultForgeCatalogPath,
} from "@/modules/data-foundation/forge-compiler/forge-catalog-store";
import { projectInitialPlanInputV2 } from "@/modules/deck-analysis/02-advanced-analysis/initial-plan/plan-v2";
import { groupComboRoutesV2, valueComboAssessmentV2, type ComboAssessmentV2Input } from "@/modules/deck-analysis/02-advanced-analysis/combos/combo-v2";
import type { ComboOutlet } from "@/modules/deck-analysis/02-advanced-analysis/combos/fixed-combos";

type CaseFiles = {
  caseId: string;
  basicPath: string;
  advancedPath: string;
};

const CASES: CaseFiles[] = [
  {
    caseId: "enduring-enchantments-cmm",
    basicPath: ".runtime/analysis-v2/basic-card-scores-20261123/enduring-scored-evidence.json",
    advancedPath: ".runtime/analysis-v2/advanced-card-scores-guarded-20261123/enduring-retained-replay.json",
  },
  {
    caseId: "nine-fingers-keene",
    basicPath: ".runtime/analysis-v2/basic-card-scores-20261123/keene-scored-evidence.json",
    advancedPath: ".runtime/analysis-v2/advanced-card-scores-guarded-20261123/keene-final.json",
  },
];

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

function mean(values: readonly number[]): number {
  if (values.length === 0) return 0;
  return Number((values.reduce((s, v) => s + v, 0) / values.length).toFixed(4));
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

function summarizeCase(cfg: CaseFiles) {
  const basicEvidence = JSON.parse(readFileSync(resolve(cfg.basicPath), "utf8")) as {
    caseId: string;
    nodeEvidence: {
      nodes: Array<{ nodeId: string; parsedInput?: Record<string, string> }>;
      payloads: Record<string, unknown>;
    };
    handoff: {
      snapshot: ResolvedDeckSnapshot;
      intrinsicCapabilities: IntrinsicCapabilitySet;
      manaAnalysis: {
        model: string;
        landCount: number;
        slowLandCount: number;
        flexibleLandCount: number;
        auxiliaryProducerCount: number;
        cards: Array<{ name: string; landOnlyOnCurve?: number; curveReadiness?: Array<{ turn: number; probability: number }> }>;
      };
      capabilityFeatures: {
        roles: unknown[];
        roleTotals: Array<{ role: string; entities: number }>;
        coverage?: { unprojectedCount?: number };
      };
      staticCharacteristics: {
        battlefieldContinuousGrants?: unknown[];
      };
    };
    selection: {
      commanderPolicy: CommanderPolicy;
      evaluatedAt: string;
    };
  };

  const advEvidence = JSON.parse(readFileSync(resolve(cfg.advancedPath), "utf8")) as {
    handoff: {
      mechanisms: {
        comparisons: number;
        modelCalls: number;
        originalFamilies: {
          comparisons: number;
          relations: Array<{ family: string; polarity?: string }>;
          chains: unknown[];
        };
      };
      knownCombos: {
        candidates: Array<{
          candidateId: string;
          sourceRecordId: string;
          components?: Array<{ oracleId: string }>;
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

  const basicV2 = buildBasicAnalysisV2({
    draft,
    snapshot,
    commanderPolicy: basicEvidence.selection.commanderPolicy,
    evaluatedAt: basicEvidence.selection.evaluatedAt,
    extractorVersion: "1.2.0",
    intrinsicCapabilities: basicEvidence.handoff.intrinsicCapabilities,
    semanticDependenciesBySource,
    manaModel: "producer-aware",
  });

  const forgeStore = new ForgeCatalogStore(resolveDefaultForgeCatalogPath(process.cwd()));
  let mechV2;
  try {
    const forgeCardsByOracle = forgeStore.getByOracleIds(basicV2.cardFacts.map((c) => c.oracleId));
    mechV2 = buildMechanismsV2(basicV2, { forgeCardsByOracle });
  } finally {
    forgeStore.close();
  }
  const planInputV2 = projectInitialPlanInputV2(basicV2);

  const v1Roles = basicEvidence.handoff.capabilityFeatures.roles.length;
  const v1RoleTotals = Object.fromEntries(
    basicEvidence.handoff.capabilityFeatures.roleTotals.map((r) => [r.role, r.entities]),
  );
  const v2RoleTotals = Object.fromEntries(
    basicV2.capabilityFeatures.roleTotals.map((r) => [
      r.role,
      { entities: r.entities, repeatable: r.repeatableEntities, oneShot: r.oneShotEntities },
    ]),
  );

  const v1MechRels = advEvidence.handoff.mechanisms.originalFamilies.relations;
  const v1FamilyCounts: Record<string, number> = {};
  for (const r of v1MechRels) v1FamilyCounts[r.family] = (v1FamilyCounts[r.family] ?? 0) + 1;

  const v2FamilyCounts: Record<string, number> = {};
  for (const r of mechV2.relations) v2FamilyCounts[r.family] = (v2FamilyCounts[r.family] ?? 0) + 1;

  const v2Synergies = mechV2.relations.filter((r) => r.polarity === "synergy").length;
  const v2AntiSynergies = mechV2.relations.filter((r) => r.polarity === "anti-synergy").length;

  const topTappedImpacts = basicV2.manaAnalysis.cards
    .map((c) => ({
      name: c.name,
      targetTurn: c.targetTurn,
      landOnlyOnCurve: Number(c.landOnlyOnCurve.toFixed(4)),
      tappedAdjustedOnCurve: Number(c.tappedAdjustedOnCurve.toFixed(4)),
      producerAwareOnCurve: Number(c.producerAwareOnCurve.toFixed(4)),
      tappedDelta: Number((c.tappedAdjustedOnCurve - c.landOnlyOnCurve).toFixed(4)),
      producerLift: Number((c.producerAwareOnCurve - c.tappedAdjustedOnCurve).toFixed(4)),
    }))
    .sort((a, b) => Math.abs(b.producerLift) + Math.abs(b.tappedDelta) - (Math.abs(a.producerLift) + Math.abs(a.tappedDelta)))
    .slice(0, 5);

  const reviews = advEvidence.handoff.knownCombos.reviews ?? [];
  const comboAssessmentsV2 = advEvidence.handoff.knownCombos.candidates.map((cand) => {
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
      components: (cand.components ?? []).map((c) => c.oracleId),
      stepKinds: (rev?.steps ?? []).map((s) => s.kind ?? "loop-step"),
      netResourceDirections: rev?.netResource ?? [{ resource: "mana", direction: "positive" }],
    };
    return valueComboAssessmentV2(input);
  });
  const routeGroupsV2 = groupComboRoutesV2(comboAssessmentsV2);

  return {
    caseId: cfg.caseId,
    deckName: snapshot.name,
    validationV2: {
      validForAnalysis: basicV2.validation.validForAnalysis,
      errors: basicV2.validation.errors.length,
      warnings: basicV2.validation.warnings.length,
    },
    mana: {
      v1: {
        landCount: basicEvidence.handoff.manaAnalysis.landCount,
        slowLandCount: basicEvidence.handoff.manaAnalysis.slowLandCount,
        flexibleLandCount: basicEvidence.handoff.manaAnalysis.flexibleLandCount,
        auxiliaryProducerCount: basicEvidence.handoff.manaAnalysis.auxiliaryProducerCount,
      },
      v2: {
        ...basicV2.manaAnalysis.quantities,
        costReductionsActive: basicV2.capabilityFeatures.costReductions.length,
        avgLandOnlyOnCurve: mean(basicV2.manaAnalysis.cards.map((c) => c.landOnlyOnCurve)),
        avgTappedAdjustedOnCurve: mean(basicV2.manaAnalysis.cards.map((c) => c.tappedAdjustedOnCurve)),
        avgProducerAwareOnCurve: mean(basicV2.manaAnalysis.cards.map((c) => c.producerAwareOnCurve)),
        topManaCurveShifts: topTappedImpacts,
      },
    },
    capabilitiesAndRoles: {
      v1: {
        roles: v1Roles,
        roleTotals: v1RoleTotals,
        unprojectedCount: basicEvidence.handoff.capabilityFeatures.coverage?.unprojectedCount ?? null,
        battlefieldGrants: basicEvidence.handoff.staticCharacteristics.battlefieldContinuousGrants?.length ?? 0,
      },
      v2: {
        roles: basicV2.capabilityFeatures.roles.length,
        roleTotals: v2RoleTotals,
        expressionsCount: basicV2.capabilityFeatures.expressionsCount,
        unprojectedCount: basicV2.capabilityFeatures.unprojectedCount,
        entryUntappers: basicV2.capabilityFeatures.entryUntappers.length,
        costReductions: basicV2.capabilityFeatures.costReductions.length,
        battlefieldGrants: basicV2.staticCharacteristics.battlefieldContinuousGrants.length,
        initialPlanSchema: planInputV2.schemaVersion,
      },
    },
    mechanisms: {
      v1: {
        comparisons: advEvidence.handoff.mechanisms.originalFamilies.comparisons,
        relations: v1MechRels.length,
        chains: advEvidence.handoff.mechanisms.originalFamilies.chains.length,
        families: v1FamilyCounts,
      },
      v2: {
        comparisons: mechV2.comparisons,
        relations: mechV2.relations.length,
        synergies: v2Synergies,
        antiSynergies: v2AntiSynergies,
        equivalenceGroups: mechV2.equivalenceGroups.length,
        chains: mechV2.chains.length,
        candidateLoops: mechV2.candidateLoops.length,
        families: v2FamilyCounts,
      },
    },
    combos: {
      v1CandidateCount: advEvidence.handoff.knownCombos.candidates.length,
      v2Assessments: comboAssessmentsV2.map((a) => ({
        candidateId: a.candidateId,
        verdict: a.verdict,
        baseValue: a.baseValue,
        conditionalBaseValue: a.conditionalBaseValue,
        gapSeverity: a.gapSeverity,
      })),
      v2RouteGroups: routeGroupsV2,
    },
  };
}

function main() {
  const args = new Set(process.argv.slice(2));
  const caseFilter = process.argv.includes("--case")
    ? process.argv[process.argv.indexOf("--case") + 1]
    : "all";

  const selected = CASES.filter((c) => caseFilter === "all" || c.caseId.includes(caseFilter));
  const reports = selected.map(summarizeCase);

  if (args.has("--json")) {
    console.log(JSON.stringify({ schemaVersion: "V1VsV2Comparison@1", reports }, null, 2));
    return;
  }

  for (const r of reports) {
    console.log(`\n=== ${r.caseId} (${r.deckName}) ===`);
    console.log(`Validation V2: valid=${r.validationV2.validForAnalysis}, errors=${r.validationV2.errors}, warnings=${r.validationV2.warnings}`);
    console.log(`Mana V1: lands=${r.mana.v1.landCount}, slow=${r.mana.v1.slowLandCount}, flex=${r.mana.v1.flexibleLandCount}, aux=${r.mana.v1.auxiliaryProducerCount}`);
    console.log(`Mana V2: frontLands=${r.mana.v2.frontLandCount}, mdfcBack=${r.mana.v2.mdfcBackLandCount}, untapped=${r.mana.v2.untappedLands}, condTapped=${r.mana.v2.conditionalTappedLands}, alwaysTapped=${r.mana.v2.alwaysTappedLands}, fetches=${r.mana.v2.fetchLands}, nonlandProducers=${r.mana.v2.nonlandProducers}, costReductions=${r.mana.v2.costReductionsActive}`);
    console.log(`Mana V2 Mean On-Curve: landOnly=${r.mana.v2.avgLandOnlyOnCurve}, tappedAdj=${r.mana.v2.avgTappedAdjustedOnCurve}, producerAware=${r.mana.v2.avgProducerAwareOnCurve}`);
    console.log(`Capabilities/Roles: V1 roles=${r.capabilitiesAndRoles.v1.roles} (unproj=${r.capabilitiesAndRoles.v1.unprojectedCount}) | V2 roles=${r.capabilitiesAndRoles.v2.roles}, expr=${r.capabilitiesAndRoles.v2.expressionsCount}, unproj=${r.capabilitiesAndRoles.v2.unprojectedCount}, grants=${r.capabilitiesAndRoles.v2.battlefieldGrants}, untappers=${r.capabilitiesAndRoles.v2.entryUntappers}, costRed=${r.capabilitiesAndRoles.v2.costReductions}`);
    console.log(`Mechanisms: V1 rels=${r.mechanisms.v1.relations}, chains=${r.mechanisms.v1.chains}, comps=${r.mechanisms.v1.comparisons} | V2 rels=${r.mechanisms.v2.relations} (syn=${r.mechanisms.v2.synergies}, anti=${r.mechanisms.v2.antiSynergies}), eqGroups=${r.mechanisms.v2.equivalenceGroups}, chains=${r.mechanisms.v2.chains}, loops=${r.mechanisms.v2.candidateLoops}, comps=${r.mechanisms.v2.comparisons}`);
    console.log(`V2 Mechanism Families:`, r.mechanisms.v2.families);
    console.log(`Combos: V1 candidates=${r.combos.v1CandidateCount}, V2 routeGroups=${r.combos.v2RouteGroups.routes.length}`);
  }
}

main();
