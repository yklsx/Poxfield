import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { summarizeRoleEffectiveness } from "./role-effectiveness";
import type { BasicAnalysisHandoffV9 } from "../../01-basic-analysis/basic-v2";
import type { bindRoleUseContext } from "./role-context-evidence";
import { roleContextCreditSchema } from "./role-context-contracts";
import {
  ROLE_MODE_ALLOCATION_POLICY,
  ROLE_NUMERIC_CONSUMPTION_POLICY,
  ROLE_NUMERIC_CONSUMPTION_V2_POLICY,
  ROLE_NUMERIC_CONSUMPTION_V3_POLICY,
  ROLE_NUMERIC_CONSUMPTION_V4_POLICY,
} from "./role-mode-allocation";
import { ROLE_RESOURCE_ACCESS_REFERENCE_POLICY } from "../../01-basic-analysis/roles/role-effectiveness-policy";

export const ROLE_CONTEXT_SCORE_POLICY = Object.freeze({
  version: "RoleContextScorePolicy@1",
  commanderWeight: 0.2,
  planWeight: 0.15,
  multiplierCap: 1.45,
  contributionOwner: "role-context",
  comboPriority: "conservative-maximum-escort-absorption",
  affinityScope: "structural-only",
  ownership: "one-relation-one-selected-use",
});
export const ROLE_CONTEXT_SCORE_V2_POLICY = Object.freeze({
  ...ROLE_CONTEXT_SCORE_POLICY,
  version: "RoleContextScorePolicy@2",
  modeAllocationPolicy: ROLE_MODE_ALLOCATION_POLICY.version,
  numericConsumptionPolicy: ROLE_NUMERIC_CONSUMPTION_POLICY.version,
});
export const ROLE_CONTEXT_SCORE_V3_POLICY = Object.freeze({
  ...ROLE_CONTEXT_SCORE_V2_POLICY,
  version: "RoleContextScorePolicy@3",
  numericConsumptionPolicy: ROLE_NUMERIC_CONSUMPTION_V2_POLICY.version,
});
export const ROLE_CONTEXT_SCORE_V4_POLICY = Object.freeze({
  ...ROLE_CONTEXT_SCORE_V3_POLICY,
  version: "RoleContextScorePolicy@4",
  numericConsumptionPolicy: ROLE_NUMERIC_CONSUMPTION_V3_POLICY.version,
  resourceReferencePolicy: ROLE_RESOURCE_ACCESS_REFERENCE_POLICY.version,
});
export const ROLE_CONTEXT_SCORE_V5_POLICY = Object.freeze({
  ...ROLE_CONTEXT_SCORE_V4_POLICY,
  version: "RoleContextScorePolicy@5",
  numericConsumptionPolicy: ROLE_NUMERIC_CONSUMPTION_V4_POLICY.version,
  resourceReferencePolicy: "RoleResourceAccessReferencePolicy@2",
});

type Basic = Pick<BasicAnalysisHandoffV9, "cardFacts" | "roleEffectiveness">;
type Use = ReturnType<typeof bindRoleUseContext>;
type Row = Basic["roleEffectiveness"]["contributions"][number];
export function roleContextUseKey(row: {
  oracleId: string;
  definitionId: string;
  locator: string;
  channel: string;
  modeId?: string;
}) {
  return hash([row.oracleId, row.definitionId, row.locator, row.channel, row.modeId ?? null]);
}

/** Pure calculation over caller-verified context. The workflow consumer must
 * build that context from the original parents rather than trust a receipt. */
export function summarizeContextualRoleEffectiveness(
  basic: Basic,
  uses: Use[],
  comboOwned: string[] = [],
  options?: {
    selectRows?: (rows: Row[]) => Row[];
    consumesChannel?: (channel: Row["channel"]) => boolean;
    consumedValue?: (summary: ReturnType<typeof summarizeRoleEffectiveness>) => number;
    summaryOptions?: Parameters<typeof summarizeRoleEffectiveness>[1];
  },
) {
  const blocked = new Set(comboOwned),
    byKey = new Map(uses.map((use) => [roleContextUseKey(use), use]));
  if (byKey.size !== uses.length) throw new Error("Duplicate role context use");
  const facts = new Map(basic.cardFacts.map((card) => [card.oracleId, card]));
  const candidates = basic.roleEffectiveness.contributions.map((row) => {
    const key = roleContextUseKey(row),
      evidence = byKey.get(key);
    if (!evidence) throw new Error("Role context omitted a contribution");
    const commanderRelationIds =
      evidence.commander.status === "bound"
        ? evidence.commander.sourceIds.filter((id) => !blocked.has(id))
        : [];
    const planClaimIds = evidence.plan.status === "bound" ? evidence.plan.sourceIds : [];
    return {
      row,
      key,
      commanderRelationIds: [...new Set(commanderRelationIds)].sort(),
      planClaimIds: [...new Set(planClaimIds)].sort(),
    };
  });
  const adjustedValue = (row: Row, commander: boolean, plan: boolean) =>
    row.baseEffectiveness *
    Math.min(
      ROLE_CONTEXT_SCORE_POLICY.multiplierCap,
      1 +
        (commander ? ROLE_CONTEXT_SCORE_POLICY.commanderWeight : 0) +
        (plan ? ROLE_CONTEXT_SCORE_POLICY.planWeight : 0),
    );
  const summarize = (values: Map<string, number>) => {
    const rows = basic.roleEffectiveness.contributions.map((row) => ({
      ...row,
      baseEffectiveness: values.get(roleContextUseKey(row)) ?? row.baseEffectiveness,
    }));
    return summarizeRoleEffectiveness(
      {
        ...basic,
        roleEffectiveness: {
          ...basic.roleEffectiveness,
          contributions: options?.selectRows ? options.selectRows(rows) : rows,
        },
      },
      options?.summaryOptions,
    );
  };
  const possible = new Map(
    candidates.map((c) => [
      c.key,
      adjustedValue(c.row, c.commanderRelationIds.length > 0, c.planClaimIds.length > 0),
    ]),
  );
  const trial = summarize(possible),
    eligible = new Set(trial.contributions.map((row) => roleContextUseKey(row)));
  for (const row of trial.effectiveTutorContributions) {
    for (const candidate of candidates)
      if (
        candidate.row.channel === "tutor" &&
        candidate.row.oracleId === row.oracleId &&
        candidate.row.definitionId === row.definitionId &&
        candidate.row.locator === row.locator
      )
        eligible.add(candidate.key);
  }
  for (let attempt = 0; attempt <= candidates.length; attempt++) {
    const relationOwner = new Map<string, string>(),
      planOwner = new Map<string, string>();
    const priority = candidates
      .filter((c) => eligible.has(c.key) && (options?.consumesChannel?.(c.row.channel) ?? true))
      .sort(
        (a, b) =>
          possible.get(b.key)! * (facts.get(b.row.oracleId)?.quantity ?? 0) -
            possible.get(a.key)! * (facts.get(a.row.oracleId)?.quantity ?? 0) ||
          a.key.localeCompare(b.key),
      );
    for (const c of priority) {
      for (const id of c.commanderRelationIds)
        if (!relationOwner.has(id)) relationOwner.set(id, c.key);
      // A plan may support multiple distinct benefits; one cited instruction's
      // context is not duplicated merely because it has multiple role labels.
      for (const id of c.planClaimIds) {
        const event = JSON.stringify([id, c.row.oracleId, c.row.definitionId, c.row.locator]);
        if (!planOwner.has(event)) planOwner.set(event, c.key);
      }
    }
    const credits = priority.flatMap((c) => {
      const commanderRelationIds = c.commanderRelationIds.filter(
        (id) => relationOwner.get(id) === c.key,
      );
      const planClaimIds = c.planClaimIds.filter(
        (id) =>
          planOwner.get(JSON.stringify([id, c.row.oracleId, c.row.definitionId, c.row.locator])) ===
          c.key,
      );
      const contextualBaseEffectiveness = adjustedValue(
        c.row,
        commanderRelationIds.length > 0,
        planClaimIds.length > 0,
      );
      if (contextualBaseEffectiveness <= c.row.baseEffectiveness) return [];
      return [
        roleContextCreditSchema.parse({
          useKey: c.key,
          oracleId: c.row.oracleId,
          definitionId: c.row.definitionId,
          locator: c.row.locator,
          channel: c.row.channel,
          ...(c.row.modeId ? { modeId: c.row.modeId } : {}),
          intrinsicBaseEffectiveness: c.row.baseEffectiveness,
          contextualBaseEffectiveness,
          incrementPerCopy: contextualBaseEffectiveness - c.row.baseEffectiveness,
          commanderAffinity: commanderRelationIds.length ? 1 : 0,
          planAlignment: planClaimIds.length ? 1 : 0,
          commanderRelationIds,
          contextPlanClaimIds: planClaimIds,
          contributionOwner: "role-context",
        }),
      ];
    });
    const summary = summarize(
      new Map(credits.map((credit) => [credit.useKey, credit.contextualBaseEffectiveness])),
    );
    const selected = new Set(summary.contributions.map((row) => roleContextUseKey(row)));
    for (const row of summary.effectiveTutorContributions) {
      for (const candidate of candidates)
        if (
          candidate.row.channel === "tutor" &&
          candidate.row.oracleId === row.oracleId &&
          candidate.row.definitionId === row.definitionId &&
          candidate.row.locator === row.locator
        )
          selected.add(candidate.key);
    }
    const unused = credits.filter((credit) => {
      if (!selected.has(credit.useKey)) return true;
      if (!options?.consumedValue) return false;
      const without = summarize(
        new Map(
          credits
            .filter((other) => other.useKey !== credit.useKey)
            .map((other) => [other.useKey, other.contextualBaseEffectiveness]),
        ),
      );
      return options.consumedValue(summary) <= options.consumedValue(without);
    });
    if (unused.length) {
      for (const credit of unused) eligible.delete(credit.useKey);
      continue;
    }
    const relationOwners = credits.flatMap((credit) =>
      credit.commanderRelationIds.map((relationId) => ({ relationId, useKey: credit.useKey })),
    );
    return {
      summary,
      credits: credits.sort((a, b) => a.useKey.localeCompare(b.useKey)),
      relationOwners: relationOwners.sort((a, b) => a.relationId.localeCompare(b.relationId)),
    };
  }
  throw new Error("Role context ownership did not close");
}
