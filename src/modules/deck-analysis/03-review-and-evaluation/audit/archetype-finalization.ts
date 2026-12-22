import { z } from "zod";
import type { RoleAwareBasicHandoff } from "../../01-basic-analysis/basic-v2";
import {
  archetypeClassificationV3Schema,
  archetypeStyleSchema,
  classifyDeckArchetypeV3,
} from "../../02-advanced-analysis/archetype-classifier-v2";
import type { AdvancedAnalysisHandoffV4 } from "../../02-advanced-analysis/workflow-v2";
import type { FinalLedgerV2, JointFeasibilityReport } from "../contracts";

export const FINAL_ARCHETYPE_POLICY = {
  version: "FinalArchetypePolicy@1",
  minimumDedicatedPlanShare: 0.5,
  minimumNonCommanderComponents: 2,
  tutorSupportCopies: 4,
} as const;

export const playerArchetypeSummarySchema = z.strictObject({
  primaryStyle: archetypeStyleSchema,
  primaryTheme: z.string().min(1),
  primaryLabel: z.string().min(1),
  secondaryThemes: z
    .array(
      z.strictObject({
        style: archetypeStyleSchema,
        theme: z.string().min(1),
        label: z.string().min(1),
      }),
    )
    .max(3),
});

export function classifyFinalDeckArchetype(
  basic: RoleAwareBasicHandoff,
  advanced: AdvancedAnalysisHandoffV4,
  ledger: FinalLedgerV2,
  feasibility: JointFeasibilityReport,
) {
  const rejected = new Set(
    feasibility.comboFeasibilities
      .filter(
        (f) =>
          f.comboDisposition === "rules-rejected" || f.comboDisposition === "unresolved-condition",
      )
      .map((f) => f.targetId),
  );
  const acceptedIds = new Set(
    ledger.comboStatuses
      .filter(
        (s) =>
          s.finalVerdict === "accepted" &&
          !s.helperOnly &&
          (s.baseValue ?? s.conditionalBaseValue ?? 0) >= 3,
      )
      .map((s) => s.routeId),
  );
  const accepted = advanced.knownCombos.routeGroups.routes.filter(
    (route) => acceptedIds.has(route.routeId) && !rejected.has(route.routeId),
  );
  const byFamily = new Map<string, typeof accepted>();
  for (const route of accepted) {
    const family = feasibility.deckWinLineReachability?.families.find((f) =>
      f.routeIds.includes(route.routeId),
    );
    const key = family?.familyId ?? [...new Set(route.components)].sort().join("|");
    const rows = byFamily.get(key) ?? [];
    rows.push(route);
    byFamily.set(key, rows);
  }
  const acceptedRouteFamilies = [...byFamily.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([familyId, routes]) => ({
      familyId,
      routeIds: routes.map((r) => r.routeId).sort(),
      representative: [...routes].sort(
        (a, b) => a.components.length - b.components.length || a.routeId.localeCompare(b.routeId),
      )[0],
    }));
  const routes = acceptedRouteFamilies.map((f) => f.representative);
  const commanderIds = new Set(basic.snapshot.commanders.map((c) => c.oracleId));
  const paths = ledger.finalPlan.paths.filter((path) => path.verdict === "accepted");
  const dedicated = paths.filter((path) =>
    accepted.some((route) => {
      if (
        !route.components.every((id) => commanderIds.has(id) || path.keySlotOracleIds.includes(id))
      )
        return false;
      const nonCommander = route.components.filter((id) => !commanderIds.has(id)).length;
      return (
        nonCommander >= FINAL_ARCHETYPE_POLICY.minimumNonCommanderComponents ||
        (nonCommander >= 1 &&
          path.commanderDependence === "required" &&
          route.components.some((id) => commanderIds.has(id)))
      );
    }),
  );
  const tutorOracleIds = new Set(
    (basic.capabilityFeatures.fineRoles ?? [])
      .filter((role) => role.fineRole === "nonland-tutor" || role.fineRole === "entomb-tutor")
      .map((role) => role.oracleId),
  );
  const tutorSupport = basic.cardFacts
    .filter((f) => tutorOracleIds.has(f.oracleId))
    .reduce((sum, f) => sum + f.quantity, 0);
  const dedicatedMain =
    dedicated.length > 0 &&
    (dedicated.length / paths.length >= FINAL_ARCHETYPE_POLICY.minimumDedicatedPlanShare ||
      tutorSupport >= FINAL_ARCHETYPE_POLICY.tutorSupportCopies ||
      (acceptedRouteFamilies.length >= 2 && dedicated.length >= 2));
  const structural = classifyDeckArchetypeV3({ basic });
  const withRoutes = classifyDeckArchetypeV3({ basic, comboRoutes: routes });
  let classification = dedicatedMain ? withRoutes : structural;
  if (dedicatedMain && !["storm", "combo"].includes(classification.primaryTheme)) {
    const combo = withRoutes.topThemes.find((t) => t.theme === "combo") ?? {
      style: "Combo" as const,
      theme: "combo",
      label: "Combo",
      points: 0,
      supportingOracleIds: [...new Set(routes.flatMap((route) => route.components))].sort(),
    };
    classification = archetypeClassificationV3Schema.parse({
      ...withRoutes,
      primaryStyle: "Combo",
      primaryTheme: "combo",
      primaryLabel: "Combo",
      runnerUpStyle: structural.primaryStyle,
      runnerUpTheme: structural.primaryTheme,
      runnerUpLabel: structural.primaryLabel,
      topThemes: [combo, ...withRoutes.topThemes.filter((t) => t.theme !== "combo")].slice(0, 6),
    });
  }
  const secondary = new Map(
    classification.topThemes
      .filter((t) => t.theme !== classification.primaryTheme)
      .map((t) => [t.theme, { style: t.style, theme: t.theme, label: t.label }]),
  );
  if (!dedicatedMain && routes.length > 0 && classification.primaryTheme !== "combo") {
    secondary.set("combo", { style: "Combo", theme: "combo", label: "Combo" });
  }
  const secondaryThemes = [...secondary.values()]
    .sort((a, b) =>
      a.theme === "combo" ? -1 : b.theme === "combo" ? 1 : a.theme.localeCompare(b.theme),
    )
    .slice(0, 3);
  return {
    policyVersion: FINAL_ARCHETYPE_POLICY.version,
    classification,
    secondaryThemes,
    acceptedRouteFamilies,
    basis: {
      acceptedDedicatedPathIds: dedicated.map((path) => path.claimId).sort(),
      acceptedPathCount: paths.length,
    },
  };
}
