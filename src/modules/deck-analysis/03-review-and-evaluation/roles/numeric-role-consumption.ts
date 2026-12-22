import {
  assertWorkflowNumericRoleEvaluation,
  buildWorkflowNumericRoleEvaluation,
} from "../../01-basic-analysis/roles/provisional-role-evaluation";
import type { RoleDeckSummary } from "./role-effectiveness";
type Basic = Parameters<typeof buildWorkflowNumericRoleEvaluation>[0];
export type WorkflowNumericRoles = ReturnType<typeof buildWorkflowNumericRoleEvaluation>;
/** Numeric ownership never adds a rule claim or grants an extra physical use. */
export function consumeWorkflowNumericRoles(
  basic: Basic,
  summary: RoleDeckSummary,
  raw: WorkflowNumericRoles,
  sourceBasic: Basic = basic,
): RoleDeckSummary {
  assertWorkflowNumericRoleEvaluation(sourceBasic, raw);
  const result = structuredClone(summary),
    facts = new Map(basic.cardFacts.map((f) => [f.oracleId, f]));
  const removed = new Set(raw.excludedContributions.map((c) => c.oracleId + ":" + c.channel));
  result.contributions = result.contributions.filter(
    (c) => !removed.has(c.oracleId + ":" + c.channel),
  );
  for (const row of result.contributions) {
    const score = raw.scores.find((s) => s.oracleId === row.oracleId && s.channel === row.channel);
    if (!score) continue;
    const source = raw.effectiveContributions.find(
      (s) =>
        s.oracleId === row.oracleId &&
        s.channel === row.channel &&
        s.definitionId === row.definitionId &&
        s.locator === row.locator,
    );
    if (!source) continue;
    const reference = row.referenceFactor ?? 1,
      prior = (basic as any).roleEffectiveness.contributions.find(
        (c: any) =>
          c.oracleId === row.oracleId &&
          c.channel === row.channel &&
          c.definitionId === row.definitionId &&
          c.locator === row.locator,
      ),
      contextFactor =
        prior && prior.baseEffectiveness > 0 ? row.baseEffectiveness / prior.baseEffectiveness : 1;
    row.baseEffectiveness = source.baseEffectiveness * contextFactor;
    row.factors = source.factors;
    row.effectiveUnits = row.baseEffectiveness * row.copies * reference;
  }
  // New unsupported uses have no proven independent mode. Choose one of them or the existing owned bundle.
  const missing = raw.scores.filter(
    (s) =>
      s.status === "provisional" &&
      !result.contributions.some((c) => c.oracleId === s.oracleId && c.channel === s.channel),
  );
  for (const id of [...new Set(missing.map((s) => s.oracleId))]) {
    const fact = facts.get(id);
    if (!fact || !["main", "command"].includes(fact.zone)) continue;
    const candidate = missing
        .filter((s) => s.oracleId === id)
        .sort((a, b) => b.units - a.units || a.channel.localeCompare(b.channel))[0],
      existing = result.contributions.filter((c) => c.oracleId === id);
    if (existing.reduce((sum, c) => sum + c.effectiveUnits, 0) >= candidate.units * fact.quantity)
      continue;
    result.contributions = result.contributions.filter((c) => c.oracleId !== id);
    result.contributions.push({
      oracleId: id,
      channel: candidate.channel,
      definitionId: "numeric-reference:" + candidate.sourceFactHash,
      locator: "/numeric-reference",
      evidenceIds: [candidate.sourceFactHash],
      baseEffectiveness: candidate.units,
      copies: fact.quantity,
      effectiveUnits: candidate.units * fact.quantity,
      factors: candidate.factors,
      ...(candidate.channel === "resource-access" ? { referenceFactor: 1 } : {}),
    });
  }
  for (const key of Object.keys(result.units) as (keyof typeof result.units)[])
    result.units[key] = result.contributions
      .filter((c) => c.channel === key)
      .reduce((sum, c) => sum + c.effectiveUnits, 0);
  result.repeatableDrawUnits = result.contributions
    .filter((c) => c.channel === "hand-replenishment" && c.factors.repeatable)
    .reduce((sum, c) => sum + c.effectiveUnits, 0);
  result.effectiveTutorContributions = result.contributions
    .filter((c) => c.channel === "tutor")
    .map((c) => ({
      oracleId: c.oracleId,
      definitionId: c.definitionId,
      locator: c.locator,
      evidenceIds: c.evidenceIds,
      copies: c.copies,
      baseEffectiveness: c.baseEffectiveness,
      breadth: 1,
      effectiveUnits: c.effectiveUnits,
    }));
  result.effectiveTutorUnits = result.effectiveTutorContributions.reduce(
    (sum, c) => sum + c.effectiveUnits,
    0,
  );
  const events = new Map<string, number>();
  for (const c of result.contributions.filter((c) =>
    ["spot-removal", "board-wipe", "counterspell", "protection", "stax"].includes(c.channel),
  )) {
    const key = c.exclusiveGroup ?? c.oracleId + ":" + c.definitionId + ":" + c.locator;
    events.set(key, Math.max(events.get(key) ?? 0, c.effectiveUnits));
  }
  result.interactionUnits = [...events.values()].reduce((sum, n) => sum + n, 0);
  if (result.resourceConsumption) {
    const oldTotal = summary.units["resource-access"],
      total = result.units["resource-access"],
      ratio = oldTotal > 0 ? total / oldTotal : 0;
    result.resourceConsumption.netUnits *= ratio;
    result.resourceConsumption.velocityUnits = total - result.resourceConsumption.netUnits;
    result.resourceConsumption.engineUnits *= ratio;
  }
  return result;
}
