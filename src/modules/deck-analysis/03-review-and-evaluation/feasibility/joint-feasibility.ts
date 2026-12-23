import { type RoleAwareBasicHandoff as BasicAnalysisHandoffV7 } from "../../01-basic-analysis/basic-v2";
import { getEffectiveCastableCost } from "../../01-basic-analysis/mana-v2";
import { computeSelectionQualityMultiplier } from "../../01-basic-analysis/roles/role-taxonomy-v3";
import { type HelperTriggerKind } from "../../02-advanced-analysis/combos/combo-feature-scoring";
import { type AdvancedAnalysisHandoffV4 } from "../../02-advanced-analysis/workflow-v2";
import { projectConditionalSupportWindows } from "../kernel/plan-window-state";
import { SLOT_ACCESS_POLICY, TUTOR_ACCESS_POLICY } from "../kernel/slot-acquisition";
import { type WorkflowNumericRoles } from "../roles/numeric-role-consumption";
import {
  jointFeasibilityReportSchema,
  type ComboDisposition,
  type FeasibilityPolicy,
  type FinalLedgerV2,
  type JointFeasibilityReport,
  type RouteFeasibility,
} from "../contracts";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { type NodeManifest } from "@/lib/workflow/contracts";
import { clamp01, round4, projectTutorAccessModeForPool } from "./joint/slot-probability";
import {
  detectPileTutors,
  hasGraveyardSupply,
  getRejectedAntiClusterHashes,
  deriveComboRouteRequirements,
  discoverHelperComboPayoffs,
  evaluateComboResolutionAndOutlet,
} from "./joint/combo-requirements";
import {
  type ReachabilityRouteInput,
  computeDeckWinLineReachability,
} from "./joint/win-line-reachability";
import {
  evaluateSingleRoute,
  computeManaScrewProfile,
  buildDiagnostics,
} from "./joint/route-diagnostics";

export { expectedManaAtTurn, projectTutorAccessMode } from "./joint/slot-probability";
export {
  deriveComboRouteRequirements,
  discoverHelperComboPayoffs,
} from "./joint/combo-requirements";
export {
  computeDeckWinLineReachability,
  type ReachabilityRouteInput,
} from "./joint/win-line-reachability";

export const D14_FEASIBILITY_V1_VERSION = "1.3.0";

export const D14_FEASIBILITY_V1_MANIFEST: NodeManifest = {
  nodeId: "D-14",
  version: D14_FEASIBILITY_V1_VERSION,
  kind: "deterministic",
  responsibility:
    "Evaluate 100-card analytical joint feasibility (non-double-counted shared-tutor acquisition, explicit combo mana/template/zone requirements, A-32-filtered anti-synergy penalties, commander-gated fragility, M1 mana-screw profile, structural role adequacy) and emit bounded structural diagnostics.",
  inputSchema:
    "BasicAnalysisHandoff@7 + AdvancedAnalysisHandoff@4 + FinalLedgerV2@1 + FeasibilityPolicy@1",
  outputSchema: "JointFeasibilityReport@1",
  dependencies: ["M3-INPUT", "A-32"],
  cachePolicy: "snapshot-hash + ledger-hash + policy-version + node-version",
  timeoutMs: 15_000,
  failurePolicy: "abort-workflow",
  owner: "review-and-evaluation",
};

export function analyzeJointFeasibility(
  basic: BasicAnalysisHandoffV7,
  advanced: AdvancedAnalysisHandoffV4,
  ledger: FinalLedgerV2,
  policy: FeasibilityPolicy,
  numericRoles?: WorkflowNumericRoles,
): JointFeasibilityReport {
  const commanderOracleIds = new Set(basic.snapshot.commanders.map((c) => c.oracleId));
  const factByOracle = new Map(basic.cardFacts.map((f) => [f.oracleId, f]));
  const manaCardByOracle = new Map(basic.manaAnalysis.cards.map((c) => [c.oracleId, c]));
  const fineRolesList = basic.capabilityFeatures.fineRoles ?? [];

  let weightedDrawVelocity = 0;
  if (fineRolesList.length > 0) {
    const drawEntriesByOracle = new Map<string, typeof fineRolesList>();
    for (const fr of fineRolesList) {
      if (fr.majorCategory !== "draw-selection") continue;
      const arr = drawEntriesByOracle.get(fr.oracleId) ?? [];
      arr.push(fr);
      drawEntriesByOracle.set(fr.oracleId, arr);
    }
    for (const [oracleId, entries] of drawEntriesByOracle.entries()) {
      const fact = factByOracle.get(oracleId);
      if (!fact) continue;
      const drawMv =
        manaCardByOracle.get(oracleId)?.effectiveManaSpentFloor ??
        getEffectiveCastableCost(fact).manaValue;
      const mvWeight =
        drawMv <= 1 ? 1.5 : drawMv <= 2 ? 1.2 : drawMv <= 3 ? 0.95 : drawMv <= 4 ? 0.65 : 0.45;
      const cmdBonus = commanderOracleIds.has(oracleId) ? 1.75 : 1.0;

      let bestRate = 0;
      for (const fr of entries) {
        const traits = fr.structuralTraits;
        if (traits?.drawQuality === "pure-topdeck-selection") {
          bestRate = Math.max(bestRate, fr.repeatable ? 0.035 : 0.015);
        } else if (traits?.agency === "opponent-driven" && fr.repeatable) {
          // 4-player pod repeatable opponent-driven engines (e.g. Mystic Remora, Rhystic Study, Esper Sentinel).
          bestRate = Math.max(bestRate, 0.22);
        } else if (fr.fineRole === "wheel") {
          // Wheel effects refresh 7 cards deep into the library.
          bestRate = Math.max(bestRate, 0.13);
        } else if (traits?.drawQuality === "selection-plus-draw") {
          const selBoost = computeSelectionQualityMultiplier(
            traits.lookDepth ?? 0,
            traits.cardsToHand ?? 0,
          );
          bestRate = Math.max(bestRate, (fr.repeatable ? 0.095 : 0.04) * selBoost);
        } else {
          bestRate = Math.max(bestRate, fr.repeatable ? 0.09 : 0.032);
        }
      }
      weightedDrawVelocity += fact.quantity * bestRate * mvWeight * cmdBonus;
    }
  } else {
    const drawOracles = new Map<string, { repeatable: boolean }>();
    for (const r of basic.capabilityFeatures.roles) {
      if (r.role !== "draw-selection") continue;
      const prev = drawOracles.get(r.oracleId);
      drawOracles.set(r.oracleId, { repeatable: Boolean(prev?.repeatable || r.repeatable) });
    }
    for (const [oracleId, info] of drawOracles.entries()) {
      const fact = factByOracle.get(oracleId);
      if (!fact) continue;
      const mvWeight =
        fact.manaValue <= 1 ? 1.45 : fact.manaValue <= 2 ? 1.15 : fact.manaValue <= 3 ? 0.9 : 0.55;
      const baseRate = info.repeatable ? 0.085 : 0.03;
      const cmdBonus = commanderOracleIds.has(oracleId) ? 1.75 : 1.0;
      weightedDrawVelocity += fact.quantity * baseRate * mvWeight * cmdBonus;
    }
  }
  const extraDrawPerTurn = Math.min(2.8, weightedDrawVelocity);
  const graveyardSupplied = hasGraveyardSupply(basic, advanced);
  const rejectedAntiClusterHashes = getRejectedAntiClusterHashes(ledger);
  const pileTutors = detectPileTutors(basic);

  // Evaluate each plan path.
  const pathFeasibilities: RouteFeasibility[] = ledger.finalPlan.paths.map((path) => {
    const slots =
      path.keySlotOracleIds.length > 0
        ? path.keySlotOracleIds.slice(0, 4)
        : path.evidenceOracleIds.slice(0, 3);
    const derivedMana = slots.reduce(
      (maxMv, id) => Math.max(maxMv, Math.round(factByOracle.get(id)?.manaValue ?? 3)),
      3,
    );
    const manaThreshold = path.manaThreshold ?? Math.min(12, Math.max(3, derivedMana + 1));
    return evaluateSingleRoute({
      basic,
      advanced,
      policy,
      rejectedAntiClusterHashes,
      targetId: path.claimId,
      targetKind: "plan-path",
      active: path.verdict !== "rejected",
      slotOracleIds: slots,
      manaThreshold,
      requiredZones: path.requiredZones,
      commanderDependence: path.commanderDependence,
      declaredEarliestTurn: path.targetTurnWindow?.earliestTurn ?? null,
      extraDrawPerTurn,
      graveyardSupplied,
    });
  });

  // Evaluate each combo route from Module 2 with strict Module-3 gap verification, full-component deployment cost,
  // and deterministic in-deck payoff discovery for helper-only trigger loops.
  const commanderIds = new Set(basic.snapshot.commanders.map((c) => c.oracleId));
  const verifiedReachabilityInputs: ReachabilityRouteInput[] = [];
  const comboFeasibilities: RouteFeasibility[] = advanced.knownCombos.routeGroups.routes.map(
    (route) => {
      const resolution = evaluateComboResolutionAndOutlet(route, advanced, ledger);
      const reqs = deriveComboRouteRequirements(
        route,
        advanced,
        factByOracle,
        basic.schemaVersion !== "BasicAnalysisHandoff@9",
      );
      const {
        manaThreshold,
        fullDeploymentMana,
        battlefieldSumMv,
        maxBattlefieldMv,
        explicitTurnMana,
        requiredZones,
        libraryZoneOracleIds,
        optionalLibraryStackerOracleIds,
        templatePools,
        externalAbilityGrantNote,
        missingExternalAbilityGrant,
      } = reqs;
      const active =
        (resolution.rulesAccepted || resolution.resolvedInModule3) && !missingExternalAbilityGrant;
      const usesCommander = route.components.some((id) => commanderIds.has(id));

      const matchingStatuses = ledger.comboStatuses.filter((c) => c.routeId === route.routeId);
      const isHelperOnly =
        matchingStatuses.length > 0 && matchingStatuses.every((s) => Boolean(s.helperOnly));
      const helperTriggerKinds = [
        ...new Set(matchingStatuses.flatMap((s) => s.helperTriggerKinds ?? [])),
      ] as HelperTriggerKind[];

      let effectiveTemplatePools = templatePools;
      let effectiveOutletCategory = resolution.outletCategory;
      let effectiveFullDeploymentMana = fullDeploymentMana;
      let effectiveResolutionNote =
        missingExternalAbilityGrant ?? externalAbilityGrantNote ?? resolution.resolutionNote;
      let helperPayoffOracleIds: string[] | undefined;
      let helperPayoffTier: "win-payoff" | "value-payoff" | "minor-payoff" | "none" | undefined;

      if (active && isHelperOnly) {
        const discovered = discoverHelperComboPayoffs(
          basic,
          helperTriggerKinds,
          new Set(route.components),
        );
        helperPayoffTier = discovered.tier;
        helperPayoffOracleIds = discovered.payoffOracleIds;
        if (discovered.tier !== "none" && discovered.payoffOracleIds.length > 0) {
          effectiveTemplatePools = [
            ...templatePools,
            { templateId: 999001, matchedOracleIds: discovered.payoffOracleIds },
          ];
          effectiveOutletCategory =
            discovered.tier === "win-payoff"
              ? "direct-win"
              : discovered.tier === "value-payoff"
                ? "repeatable-resource-needs-outlet"
                : "finite-benefit";
          const minPayoffMv = Math.min(
            ...discovered.payoffOracleIds.map((oid) =>
              Math.round(factByOracle.get(oid)?.manaValue ?? 3),
            ),
          );
          effectiveFullDeploymentMana = Math.min(24, fullDeploymentMana + Math.max(0, minPayoffMv));
          const payoffNames = discovered.payoffOracleIds
            .map((oid) => factByOracle.get(oid)?.name ?? oid)
            .slice(0, 3);
          const extraCount = discovered.payoffOracleIds.length - payoffNames.length;
          effectiveResolutionNote = `Trigger/helper loop evaluated with in-deck payoff slot (${payoffNames.join(", ")}${extraCount > 0 ? `, +${extraCount} more` : ""}).`;
        } else {
          effectiveOutletCategory = "finite-benefit";
          effectiveResolutionNote =
            effectiveResolutionNote ??
            "Trigger/helper loop without a detected standalone in-deck win payoff.";
        }
      }

      const includeInReachability =
        active &&
        (!isHelperOnly || helperPayoffTier === "win-payoff" || helperPayoffTier === "value-payoff");
      if (includeInReachability) {
        verifiedReachabilityInputs.push({
          routeId: route.routeId,
          components: [...route.components],
          libraryZoneOracleIds,
          optionalLibraryStackerOracleIds,
          templatePools: effectiveTemplatePools,
          manaThreshold,
          requiredZones,
          outletCategory: effectiveOutletCategory,
        });
      }
      const comboDispositionHint: ComboDisposition | undefined = resolution.rulesRejected
        ? "rules-rejected"
        : !active
          ? "unresolved-condition"
          : undefined;
      return evaluateSingleRoute({
        basic,
        advanced,
        policy,
        rejectedAntiClusterHashes,
        targetId: route.routeId,
        targetKind: "combo-route",
        active,
        computeConditionalTimelineWhenInactive: comboDispositionHint === "unresolved-condition",
        comboDispositionHint,
        outletCategory: effectiveOutletCategory,
        prerequisiteBucket: resolution.prerequisiteBucket,
        unresolvedGaps: resolution.unresolvedGaps,
        resolutionNote: effectiveResolutionNote,
        slotOracleIds: route.components,
        libraryZoneOracleIds,
        optionalLibraryStackerOracleIds,
        templatePools: effectiveTemplatePools,
        manaThreshold,
        fullDeploymentMana: effectiveFullDeploymentMana,
        battlefieldSumMv,
        maxBattlefieldMv,
        explicitTurnMana,
        helperPayoffOracleIds,
        helperPayoffTier,
        requiredZones,
        commanderDependence: usesCommander ? "required" : "independent",
        extraDrawPerTurn,
        graveyardSupplied,
        pileTutors,
      });
    },
  );

  const deckWinLineReachability = computeDeckWinLineReachability({
    basic,
    advanced,
    policy,
    verifiedRoutes: verifiedReachabilityInputs,
    rejectedAntiClusterHashes,
    extraDrawPerTurn,
    graveyardSupplied,
    pileTutors,
  });

  const manaScrewProfile = computeManaScrewProfile(basic, policy);

  // G2: Upgrade planSpeedTier to reflect low-curve fast-mana turbo decks & whole-deck reachability.
  const nonlandsForPace = basic.cardFacts.filter(
    (f) => !(f.faces[0]?.typeLine ?? "").toLowerCase().includes("land"),
  );
  const nonlandCopiesForPace = nonlandsForPace.reduce((s, f) => s + f.quantity, 0);
  const avgCastableMv =
    nonlandCopiesForPace > 0
      ? nonlandsForPace.reduce(
          (s, f) => s + getEffectiveCastableCost(f).manaValue * f.quantity,
          0,
        ) / nonlandCopiesForPace
      : 3.0;
  const earlySpellCopies = nonlandsForPace
    .filter((f) => getEffectiveCastableCost(f).manaValue <= 2)
    .reduce((s, f) => s + f.quantity, 0);
  const earlySpellDensity = nonlandCopiesForPace > 0 ? earlySpellCopies / nonlandCopiesForPace : 0;

  const activeTypicalTurns = [...pathFeasibilities, ...comboFeasibilities]
    .filter((r) => r.status === "feasible" || r.status === "conditional-feasible")
    .map(
      (r) =>
        r.typicalViableTurn ??
        (r.earliestViableTurn !== null ? Math.min(10, r.earliestViableTurn + 3) : 9),
    );
  if (deckWinLineReachability.typicalAnyWinLineTurn !== null) {
    activeTypicalTurns.push(deckWinLineReachability.typicalAnyWinLineTurn);
  } else if (deckWinLineReachability.earliestAnyWinLineTurn !== null) {
    activeTypicalTurns.push(Math.min(10, deckWinLineReachability.earliestAnyWinLineTurn + 3));
  }
  const fastestTurn = activeTypicalTurns.length > 0 ? Math.min(...activeTypicalTurns) : 8;
  const isTurboFastCurve =
    avgCastableMv <= 2.35 &&
    manaScrewProfile.weightedFastManaSources >= 5.0 &&
    earlySpellDensity >= 0.55;
  const planSpeedTier: "fast" | "midrange" | "late" =
    fastestTurn <= 5 || isTurboFastCurve
      ? "fast"
      : fastestTurn <= 7 || avgCastableMv <= 3.6
        ? "midrange"
        : "late";

  // G2: Upgrade commanderFragilityOverall to combine recast-tax fragility, commander synergy share,
  // and commander-gated support cards (e.g. Fierce Guardianship, Deflecting Swat, Jeska's Will, Mox Amber).
  const activePathList = pathFeasibilities.filter((p) => p.status !== "inactive");
  const commanderDependentFragilities = activePathList
    .filter((p) => p.commanderTaxImpact.commanderDependence !== "independent")
    .map((p) => p.commanderTaxImpact.fragilityScore);
  const dependentShare =
    activePathList.length > 0 ? commanderDependentFragilities.length / activePathList.length : 0;
  const recastTaxFragility =
    commanderDependentFragilities.length > 0
      ? (0.6 * Math.max(...commanderDependentFragilities) +
          0.4 *
            (commanderDependentFragilities.reduce((sum, f) => sum + f, 0) /
              commanderDependentFragilities.length)) *
        (0.35 + 0.65 * dependentShare)
      : 0;

  let totalSynergyWeight = 0;
  let commanderSynergyWeight = 0;
  for (const rel of advanced.mechanisms.relations) {
    if (rel.polarity !== "synergy") continue;
    const w = rel.candidateScore ?? 0.25;
    totalSynergyWeight += w;
    if (commanderIds.has(rel.from.oracleId) || commanderIds.has(rel.to.oracleId)) {
      commanderSynergyWeight += w;
    }
  }
  const commanderSynergyShare =
    totalSynergyWeight > 0 ? clamp01(commanderSynergyWeight / totalSynergyWeight) : 0;

  const cheapMainLegendaries = basic.cardFacts
    .filter(
      (f) =>
        f.zone === "main" &&
        /\bLegendary\b/.test(f.faces[0]?.typeLine ?? "") &&
        /\b(?:Creature|Planeswalker)\b/.test(f.faces[0]?.typeLine ?? "") &&
        getEffectiveCastableCost(f).manaValue <= 2,
    )
    .reduce((s, f) => s + f.quantity, 0);
  const hasCheapCommander = basic.snapshot.commanders.some(
    (c) => getEffectiveCastableCost(c).manaValue <= 2,
  );
  let commanderGatedCardCount = 0;
  for (const f of basic.cardFacts) {
    if (f.zone !== "main") continue;
    const txt = f.faces.map((fc) => fc.oracleText ?? "").join(" ");
    if (/\bif\s+you\s+control\s+a\s+commander\b|\bcontrol\s+a\s+commander\b/i.test(txt)) {
      commanderGatedCardCount += f.quantity;
    } else if (
      hasCheapCommander &&
      cheapMainLegendaries <= 3 &&
      /\blegendary\s+creatures?\s+and\s+planeswalkers?\s+you\s+control\b/i.test(txt)
    ) {
      commanderGatedCardCount += f.quantity;
    }
  }
  const gatedFragility = Math.min(0.25, commanderGatedCardCount * 0.045);

  const commanderFragilityOverall =
    commanderDependentFragilities.length === 0 &&
    commanderGatedCardCount === 0 &&
    commanderSynergyShare < 0.1
      ? 0
      : round4(
          clamp01(
            0.65 * recastTaxFragility +
              0.2 * Math.min(1, commanderSynergyShare * 1.6) +
              gatedFragility,
          ),
        );

  // Strictly measure system blind spots (unsupported search pools), NOT confirmed deck weaknesses (infeasible routes)
  // or opponent-library target-dependent searches (e.g. Path to Exile).
  const unsupportedPools = basic.staticSearchPools.filter((p) => p.status === "unsupported").length;
  const totalPools = basic.staticSearchPools.length;
  const unsupportedMechanismRatio = round4(
    clamp01(totalPools > 0 ? unsupportedPools / totalPools : 0),
  );

  const diagnostics = buildDiagnostics({
    basic,
    advanced,
    ledger,
    policy,
    planSpeedTier,
    pathFeasibilities,
    comboFeasibilities,
    commanderFragilityOverall,
    manaScrewProfile,
    numericRoles,
  });

  return jointFeasibilityReportSchema.parse({
    schemaVersion: "JointFeasibilityReport@1",
    nodeVersion: numericRoles
      ? "2.67.0"
      : basic.schemaVersion === "BasicAnalysisHandoff@9"
        ? basic.roleEffectiveness.schemaVersion === "RoleEvidence@12"
          ? "1.9.0"
          : basic.roleEffectiveness.schemaVersion === "RoleEvidence@11"
            ? "1.8.0"
            : basic.roleEffectiveness.schemaVersion === "RoleEvidence@10"
              ? "1.7.0"
              : basic.roleEffectiveness.schemaVersion === "RoleEvidence@9"
                ? "1.6.0"
                : basic.roleEffectiveness.schemaVersion === "RoleEvidence@8"
                  ? "1.5.0"
                  : "1.4.0"
        : D14_FEASIBILITY_V1_VERSION,
    ...(basic.schemaVersion === "BasicAnalysisHandoff@9"
      ? {
          supportWindowAnalysis: projectConditionalSupportWindows(basic, [
            ...new Set([
              ...ledger.finalPlan.paths
                .filter((path) => path.verdict === "accepted")
                .flatMap((path) => path.keySlotOracleIds),
              ...ledger.comboStatuses
                .filter((status) => status.finalVerdict === "accepted")
                .flatMap((status) => status.components),
            ]),
          ]),
          accessCoverage: {
            slotPolicyVersion: SLOT_ACCESS_POLICY.version,
            tutorPolicyVersion: TUTOR_ACCESS_POLICY.version,
            estimateKind: "uncalibrated-readiness-interpolation",
            excludedTutorOracleIds: [
              ...new Set(
                basic.staticSearchPools
                  .filter(
                    (pool) =>
                      pool.status !== "exact" || !projectTutorAccessModeForPool(basic, pool),
                  )
                  .map((pool) => pool.oracleId),
              ),
            ].sort(),
            assumptions: [
              "Uniform sampling without replacement; one physical source fills at most one required slot.",
              "Readiness interpolates between natural access and eligible-tutor access under a declared heuristic policy.",
              "Timing, colored payment, variable output, pile tutors and recovery require separate state evaluation.",
              "Overlapping pile-access alternatives use union bounds; the reported point selects a supported single-access estimate.",
            ],
          },
        }
      : {}),
    policyVersion: policy.version,
    snapshotHash: basic.snapshot.contentHash,
    planSpeedTier,
    pathFeasibilities,
    comboFeasibilities,
    deckWinLineReachability,
    manaScrewProfile,
    commanderFragilityOverall,
    unsupportedMechanismRatio,
    diagnostics,
  });
}
