import {
  ROLE_AGGREGATION_POLICY,
  saturateRoleUnits,
  type RoleDeckSummary,
} from "./role-effectiveness";
import { z } from "zod";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
export const HAND_FILTERING_BENEFIT_POLICY = Object.freeze({
  version: "HandFilteringBenefitPolicy@1",
  scope: "already-selected-source-instruction-role-units",
  identity: "oracle-definition-instruction",
  sameBenefit: "maximum-selected-channel",
  independentBenefits: "retain-separately",
  tieBreak: "hand-before-filtering",
  selection: "caller-must-bind-and-select-compatible-modes-first",
  quantity: "effective-units-already-include-physical-copy-count",
});
type Channel = "hand-replenishment" | "filtering";
export type SelectedHandFilteringBenefit = {
  oracleId: string;
  definitionId: string;
  locator: string;
  channel: Channel;
  effectiveUnits: number;
};
/** Assign already-selected comparable units to one owner per source instruction.
 * This does not select modes, predict draws or create access probabilities. */
export function attributeHandFilteringBenefits(rows: readonly SelectedHandFilteringBenefit[]) {
  const seen = new Set<string>(),
    groups = new Map<string, SelectedHandFilteringBenefit[]>();
  for (const row of rows) {
    if (
      !row.oracleId ||
      !row.definitionId ||
      !row.locator ||
      !["hand-replenishment", "filtering"].includes(row.channel) ||
      !Number.isFinite(row.effectiveUnits) ||
      row.effectiveUnits < 0
    )
      throw Error("Invalid selected hand or filtering benefit");
    const eventKey = hash([row.oracleId, row.definitionId, row.locator]),
      rowKey = hash([eventKey, row.channel]);
    if (seen.has(rowKey)) throw Error("Duplicate selected source-channel benefit");
    seen.add(rowKey);
    groups.set(eventKey, [...(groups.get(eventKey) ?? []), { ...row }]);
  }
  const credits = [...groups]
    .sort(([a], [b]) => a.localeCompare(b))
    .flatMap(([eventKey, values]) => {
      const ranked = [...values].sort(
          (a, b) =>
            b.effectiveUnits - a.effectiveUnits || (a.channel === "hand-replenishment" ? -1 : 1),
        ),
        owner = ranked[0];
      return ranked.map((row, index) => ({
        ...row,
        eventKey,
        ownerChannel: owner.channel,
        retainedUnits: index === 0 ? row.effectiveUnits : 0,
        reason:
          index === 0
            ? ("selected-event-owner" as const)
            : ("same-event-other-channel-owned" as const),
      }));
    });
  const sum = (channel: Channel) =>
      credits.filter((c) => c.channel === channel).reduce((total, c) => total + c.retainedUnits, 0),
    handUnits = sum("hand-replenishment"),
    filteringUnits = sum("filtering"),
    totalUnits = handUnits + filteringUnits;
  if (!Number.isFinite(totalUnits))
    throw Error("Hand/filtering benefit sum exceeds numeric capacity");
  const body = {
    schemaVersion: "HandFilteringBenefitOwnership@1" as const,
    visibility: "internal" as const,
    policyVersion: HAND_FILTERING_BENEFIT_POLICY.version,
    inputHash: hash([...rows].sort((a, b) => hash(a).localeCompare(hash(b)))),
    handUnits,
    filteringUnits,
    totalUnits,
    credits,
  };
  return { ...body, ownershipHash: hash(body) };
}

export const handFilteringBenefitOwnershipSchema = z.custom<
  ReturnType<typeof attributeHandFilteringBenefits>
>((value) => {
  try {
    if (
      !value ||
      typeof value !== "object" ||
      !("credits" in value) ||
      !Array.isArray(value.credits)
    )
      return false;
    const rows = value.credits.map((c) => ({
      oracleId: c.oracleId,
      definitionId: c.definitionId,
      locator: c.locator,
      channel: c.channel,
      effectiveUnits: c.effectiveUnits,
    }));
    return hash(attributeHandFilteringBenefits(rows)) === hash(value);
  } catch {
    return false;
  }
}, "Invalid or detached hand/filtering ownership receipt");

export function projectOwnedHandFilteringSummary(
  summary: RoleDeckSummary,
  resourceConsumption: boolean,
) {
  const ownership = attributeHandFilteringBenefits(
    summary.contributions
      .filter((r) => r.channel === "hand-replenishment" || r.channel === "filtering")
      .map((r) => ({
        oracleId: r.oracleId,
        definitionId: r.definitionId,
        locator: r.locator,
        channel: r.channel as "hand-replenishment" | "filtering",
        effectiveUnits: r.effectiveUnits,
      })),
  );
  return {
    ownership,
    modeObjectiveUnits:
      ownership.totalUnits +
      (resourceConsumption
        ? summary.units["resource-access"] +
          summary.units["hand-replenishment"] +
          (summary.resourceConsumption?.netUnits ?? 0)
        : 0),
    availabilityScore: saturateRoleUnits(
      ownership.totalUnits + summary.units["resource-access"],
      ROLE_AGGREGATION_POLICY.drawScale,
    ),
  };
}
export function consumeOwnedResourceConsistency(
  vector: { nodeVersion: string; features: { ownedResourceAvailabilityScore?: number } },
  legacyScore: number,
  responseExponent: number,
) {
  if (!["2.40.0", "2.41.0", "2.42.0"].includes(vector.nodeVersion)) return legacyScore;
  const score = vector.features.ownedResourceAvailabilityScore;
  if (score === undefined || !Number.isFinite(score) || score < 0 || score > 1)
    throw Error("Missing owned resource availability");
  return Math.pow(score, responseExponent);
}
