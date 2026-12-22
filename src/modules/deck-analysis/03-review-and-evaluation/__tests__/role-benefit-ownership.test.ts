import { assertPlayerSafeProjection } from "../handoff";
import { describe, it, expect } from "vitest";
import * as ownership from "../roles/role-benefit-ownership";
const row = (
  oracleId: string,
  locator: string,
  channel: "hand-replenishment" | "filtering",
  effectiveUnits: number,
) => ({ oracleId, definitionId: "ability:" + oracleId, locator, channel, effectiveUnits });
describe("source event hand and filtering benefit ownership", () => {
  it("owns one benefit once while retaining a different source event", () => {
    const input = [
        row("source-a", "/abilities/0/instructions/0", "hand-replenishment", 2),
        row("source-a", "/abilities/0/instructions/0", "filtering", 1),
        row("source-b", "/abilities/0/instructions/0", "filtering", 3),
      ],
      before = structuredClone(input),
      result = ownership.attributeHandFilteringBenefits(input);
    expect(result.totalUnits).toBe(5);
    expect(result.handUnits).toBe(2);
    expect(result.filteringUnits).toBe(3);
    expect(result.credits.filter((r) => r.retainedUnits > 0)).toHaveLength(2);
    expect(input).toEqual(before);
  });
  it("retains separate instructions and abilities on one source", () => {
    const input = [
      row("a", "/abilities/0/instructions/0", "hand-replenishment", 2),
      row("a", "/abilities/0/instructions/1", "filtering", 3),
    ];
    expect(ownership.attributeHandFilteringBenefits(input).totalUnits).toBe(5);
  });
  it("takes the stronger same-event channel and keeps a stable owner on ties", () => {
    const input = [
        row("a", "/abilities/0/instructions/0", "hand-replenishment", 1),
        row("a", "/abilities/0/instructions/0", "filtering", 3),
      ],
      result = ownership.attributeHandFilteringBenefits(input);
    expect(result.totalUnits).toBe(3);
    expect(result.handUnits).toBe(0);
    const tied = input.map((r) => ({ ...r, effectiveUnits: 2 }));
    expect(ownership.attributeHandFilteringBenefits(tied)).toEqual(
      ownership.attributeHandFilteringBenefits([...tied].reverse()),
    );
  });
  it("keeps known zero distinct from invalid or omitted numeric evidence", () => {
    expect(
      ownership.attributeHandFilteringBenefits([
        row("a", "/abilities/0/instructions/0", "filtering", 0),
      ]).totalUnits,
    ).toBe(0);
    for (const value of [undefined, NaN, Infinity, -1])
      expect(() =>
        ownership.attributeHandFilteringBenefits([
          {
            ...row("a", "/abilities/0/instructions/0", "filtering", 0),
            effectiveUnits: value as number,
          },
        ]),
      ).toThrow();
  });
  it("rejects duplicate selected rows and unsupported channels rather than silently merging them", () => {
    const a = row("a", "/abilities/0/instructions/0", "filtering", 1);
    expect(() => ownership.attributeHandFilteringBenefits([a, a])).toThrow();
    expect(() =>
      ownership.attributeHandFilteringBenefits([{ ...a, channel: "tutor" as "filtering" }]),
    ).toThrow();
  });
});

it("keeps benefit ownership receipts and derived totals out of player projections", () => {
  for (const key of [
    "handFilteringBenefitOwnership",
    "retainedUnits",
    "ownerChannel",
    "ownedHandFilteringUnits",
    "ownedResourceAvailabilityScore",
    "handUnits",
    "totalUnits",
    "eventKey",
    "ownershipHash",
    "modeObjectiveUnits",
    "availabilityScore",
    "effectiveUnits",
  ])
    for (const value of [
      { nested: { [key]: "internal" } },
      { text: JSON.stringify({ [key]: "internal" }) },
    ])
      expect(() => assertPlayerSafeProjection(value)).toThrow();
  for (const schema of ["HandFilteringBenefitOwnership@1", "HandFilteringBenefitPolicy@1"])
    expect(() => assertPlayerSafeProjection({ text: schema })).toThrow();
});

it("validates ownership hashes and rejects altered owners or retained amounts", () => {
  const receipt = ownership.attributeHandFilteringBenefits([
    row("a", "/abilities/0/instructions/0", "hand-replenishment", 2),
    row("a", "/abilities/0/instructions/0", "filtering", 1),
  ]);
  expect(ownership.handFilteringBenefitOwnershipSchema.safeParse(receipt).success).toBe(true);
  for (const key of ["retainedUnits", "ownerChannel"] as const) {
    const changed = structuredClone(receipt);
    if (key === "retainedUnits") changed.credits[0].retainedUnits += 1;
    else
      changed.credits[0].ownerChannel =
        changed.credits[0].ownerChannel === "filtering" ? "hand-replenishment" : "filtering";
    expect(ownership.handFilteringBenefitOwnershipSchema.safeParse(changed).success).toBe(false);
  }
});
