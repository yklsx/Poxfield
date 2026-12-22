import { describe, it, expect } from "vitest";
import basicFixture from "../__fixtures__/finite-closeout-fixture.json";
import cases from "../__fixtures__/provisional-role-evaluation-fixture.json";
import {
  buildNonBlockingRoleEvaluation,
  consumeNumericRoleEvaluations,
  type RequestedRoleEvaluation,
} from "../roles/provisional-role-evaluation";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { assertPlayerSafeProjection } from "../../03-review-and-evaluation/handoff";
const basic = basicFixture as unknown as Parameters<typeof buildNonBlockingRoleEvaluation>[0];
const requests = cases.requests as RequestedRoleEvaluation[];
const output = buildNonBlockingRoleEvaluation(basic, requests);
describe("explicit numeric evaluation boundary", () => {
  it("returns a consumable number for every declared representative role", () => {
    const consumed = consumeNumericRoleEvaluations(output);
    expect(consumed).toHaveLength(requests.length);
    expect(consumed.every((r) => Number.isFinite(r.units) && r.units >= 0)).toBe(true);
    expect(
      output.scores.map((r) => ({
        oracleId: r.oracleId,
        requestedChannel: r.requestedChannel,
        channel: r.channel,
        units: r.units,
        status: r.status,
      })),
    ).toEqual(cases.expected);
    expect(consumed.filter((r) => r.provisional).length).toBeGreaterThan(0);
  });
  it("keeps prior numeric references unchanged and fills all prior missing values", () => {
    for (const prior of cases.prior) {
      const row = output.scores.find(
        (r) => r.oracleId === prior.oracleId && r.requestedChannel === prior.channel,
      )!;
      if (prior.units !== null) expect(row.units).toBe(prior.units);
      else expect(Number.isFinite(row.units)).toBe(true);
    }
  });
  it("preserves explicit dynamic payment assumptions without asserting a mechanism", () => {
    const row = output.scores.find((r) => r.oracleId === cases.dynamicOracle)!;
    expect(row.assumptions).toEqual(expect.arrayContaining(cases.dynamicAssumptions));
    expect(row.verifiedMechanismEvidence).toBe(false);
    expect(row.status).toBe("provisional");
  });
  it("separates opponent compensation and routes stack and non-draw access correctly", () => {
    expect(output.excludedContributions.map((r) => r.oracleId).sort()).toEqual(
      [...cases.opponentCompensation].sort(),
    );
    for (const r of cases.reroutes)
      expect(output.scores.find((s) => s.oracleId === r.oracleId)?.channel).toBe(r.channel);
    expect(
      output.effectiveContributions.some(
        (c) => cases.opponentCompensation.includes(c.oracleId) && c.channel === "sustained-ramp",
      ),
    ).toBe(false);
  });
  it("does not mutate original facts and binds the complete numeric artifact", () => {
    const before = hash(basic);
    expect(buildNonBlockingRoleEvaluation(basic, requests)).toEqual(output);
    expect(hash(basic)).toBe(before);
    const tampered = structuredClone(output);
    tampered.scores[0].units += 1;
    expect(() => consumeNumericRoleEvaluations(tampered)).toThrow(/binding/);
  });
  it("still rejects identity mistakes and duplicate requests", () => {
    expect(() => buildNonBlockingRoleEvaluation(basic, [requests[0], requests[0]])).toThrow(
      /Duplicate/,
    );
    expect(() =>
      buildNonBlockingRoleEvaluation(basic, [
        { ...requests[0], oracleId: "unknown", printedSource: undefined },
      ]),
    ).toThrow(/identity/);
    expect(() =>
      buildNonBlockingRoleEvaluation(basic, [{ ...requests[0], faceIndex: -1 }]),
    ).toThrow(/identity/);
    const printed = requests.find((r) => r.printedSource)!;
    expect(() =>
      buildNonBlockingRoleEvaluation(basic, [
        { ...printed, printedSource: { ...printed.printedSource!, oracleId: "wrong" } },
      ]),
    ).toThrow(/identity/);
  });
  it("blocks internal numeric records in nested player projections", () => {
    for (const value of [
      { numericRoleEvaluation: output },
      { nested: { sourceFactHash: output.scores[0].sourceFactHash } },
      { provisionalRoleEvaluations: consumeNumericRoleEvaluations(output) },
    ])
      expect(() => assertPlayerSafeProjection(value)).toThrow();
  });
});
