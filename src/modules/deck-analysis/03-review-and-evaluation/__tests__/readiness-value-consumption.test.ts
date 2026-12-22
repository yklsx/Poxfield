import { describe, expect, it } from "vitest";
import * as features from "../evaluation/feature-aggregate-v2";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import fixture from "../__fixtures__/readiness-numeric-fixture.json";
import { ATTRIBUTION_POLICY_V1 } from "../policies";
import { assertPlayerSafeProjection } from "../handoff";
import { assertMarkdownPrivacySafe } from "../../04-report/workflow-v2";
import { buildEnrichedGamePlanPaths } from "../../04-report/report-compose-v2";

const source = {
  snapshotHash: hash("synthetic-snapshot"),
  ledgerHash: hash("synthetic-ledger"),
  sampledReportHash: hash("synthetic-readiness"),
  supportReportHash: null,
};
const windows = (mean: number) =>
  [5, 7, 10].map((turn) => ({
    turn,
    mean,
    low: Math.max(0, mean - 0.1),
    high: Math.min(1, mean + 0.1),
  }));
const route = (id: string, mean: number) => ({
  routeId: id,
  eventId: "event:" + id,
  verdict: "accepted",
  status: "estimated",
  measurementKind: "source-starting-frame",
  planClaimIds: [],
  windows: windows(mean),
  supportCases: [],
});
function run(routes: unknown[], plans: unknown[] = []) {
  expect(features).toHaveProperty("evaluateReadinessValue");
  return features.evaluateReadinessValue({
    schemaVersion: "ReadinessValueInput@1",
    source,
    routes,
    plans,
  });
}

describe("numeric use of declared readiness evidence", () => {
  it("does not publish a legacy route clock or execution probability as conditional setup evidence", () => {
    const parent = {
      internal: {
        jointFeasibility: fixture.feasibility,
        featureVector: { readinessConsumption: {} },
      },
      publicSummary: { finalPlan: fixture.ledger.finalPlan },
    } as unknown as Parameters<typeof buildEnrichedGamePlanPaths>[0];
    const paths = buildEnrichedGamePlanPaths(parent, (ids) =>
      ids.map((oracleId) => ({ oracleId, name: "Synthetic source" })),
    );
    expect(paths.length).toBeGreaterThan(0);
    for (const path of paths) {
      expect(path.feasibility.typicalViableTurn).toBeNull();
      expect(path.feasibility.turn7JointProbability).toBeNull();
      expect(path.feasibility.timeline).toEqual([]);
    }
  });
  it("blocks derived availability in nested player objects and serialized Markdown", () => {
    expect(() => assertPlayerSafeProjection({ nested: [{ availabilityScore: 0.5 }] })).toThrow(
      /privacy/i,
    );
    expect(() => assertMarkdownPrivacySafe("Internal availabilityScore: 0.5")).toThrow(/privacy/i);
    expect(() => assertMarkdownPrivacySafe("ReadinessValuePolicy@1")).toThrow(/privacy/i);
    expect(() =>
      assertPlayerSafeProjection({
        text: JSON.stringify({ schemaVersion: "ReadinessValueEvaluation@1" }),
      }),
    ).toThrow(/privacy/i);
  });
  it("replaces the legacy plan proxy in the explicit numeric consumer while preserving the prior mode", () => {
    const f = fixture as unknown as {
      basic: Parameters<typeof features.aggregateDeckFeaturesV2>[0];
      advanced: Parameters<typeof features.aggregateDeckFeaturesV2>[1];
      ledger: Parameters<typeof features.aggregateDeckFeaturesV2>[2];
      feasibility: Parameters<typeof features.aggregateDeckFeaturesV2>[3];
      reviewResult: NonNullable<
        Parameters<typeof features.aggregateDeckFeaturesV2>[5]
      >["reviewResult"];
      sampledReadiness: NonNullable<
        Parameters<typeof features.aggregateDeckFeaturesV2>[5]
      >["sampledReadiness"];
      supportReadiness: NonNullable<
        Parameters<typeof features.aggregateDeckFeaturesV2>[5]
      >["supportReadiness"];
    };
    const context = {
        reviewResult: f.reviewResult,
        abilityScope: true,
        modeAllocation: true,
        filteringConsumption: true,
        resourceConsumption: true,
        topLibraryConsumption: true,
        sampledReadiness: f.sampledReadiness,
        supportReadiness: f.supportReadiness,
      },
      old = features.aggregateDeckFeaturesV2(
        f.basic,
        f.advanced,
        f.ledger,
        f.feasibility,
        ATTRIBUTION_POLICY_V1,
        context,
      ),
      current = features.aggregateDeckFeaturesV2(
        f.basic,
        f.advanced,
        f.ledger,
        f.feasibility,
        ATTRIBUTION_POLICY_V1,
        { ...context, readinessConsumption: true },
      );
    expect(current.readinessConsumption).toBeDefined();
    expect(current.nodeVersion).not.toBe(old.nodeVersion);
    expect(current.features.planAvailabilityReferenceScore).toBe(
      current.readinessConsumption!.planAvailabilityScore,
    );
    expect(old).not.toHaveProperty("readinessConsumption");
  });
  it("changes route value continuously with modeled readiness instead of retaining the old feasibility proxy", () => {
    const low = run([route("A", 0.25)]),
      high = run([route("A", 0.75)]);
    expect(high.routes[0].valueFactor).toBeGreaterThan(low.routes[0].valueFactor);
    expect(low.routes[0].basis).toBe("modeled-readiness-reference");
    expect(low.routes[0].referenceGrade).not.toBeNull();
    expect(high.source).toEqual(source);
  });
  it("keeps unknown readiness separate from a sampled zero and rejected rules", () => {
    const unknown = run([{ ...route("A", 0.25), status: "unquantified", windows: [] }]),
      zero = run([route("A", 0)]),
      rejected = run([
        { ...route("A", 0.25), verdict: "rejected", status: "not-accepted", windows: [] },
      ]);
    expect(unknown.routes[0].referenceGrade).toBeNull();
    expect(unknown.routes[0].basis).toBe("structural-potential-only");
    expect(zero.routes[0].referenceGrade).toBe(0);
    expect(zero.routes[0].samplingBounds!.high).toBeGreaterThan(0);
    expect(rejected.routes[0].valueFactor).toBe(0);
  });
  it("uses declared same-window support as its own reference without multiplying independent probabilities", () => {
    const base = route("A", 0.75),
      low = run([
        {
          ...base,
          supportCases: [{ eventId: "threat:A", kind: "recover", windows: windows(0.25) }],
        },
      ]),
      high = run([
        {
          ...base,
          supportCases: [{ eventId: "threat:A", kind: "recover", windows: windows(0.75) }],
        },
      ]);
    expect(high.routes[0].valueFactor).toBeGreaterThan(low.routes[0].valueFactor);
    expect(low.routes[0].supportReferenceGrade).toBe(0.25);
    expect(low.scope).toBe("heuristic-value-from-conditional-readiness-not-win-probability");
  });
  it("does not replace missing source prerequisites with a declared component budget", () => {
    const result = run([{ ...route("A", 0.75), measurementKind: "declared-component-budget" }]);
    expect(result.routes[0].referenceGrade).toBeNull();
    expect(result.routes[0].basis).toBe("structural-potential-only");
  });
  it("consumes accepted plan access and rejects duplicate route identities", () => {
    const low = run(
        [],
        [{ claimId: "plan:A", verdict: "accepted", status: "estimated", windows: windows(0.25) }],
      ),
      high = run(
        [],
        [{ claimId: "plan:A", verdict: "accepted", status: "estimated", windows: windows(0.75) }],
      );
    expect(high.planAvailabilityScore).toBeGreaterThan(low.planAvailabilityScore);
    expect(() => run([route("A", 0.25), route("A", 0.75)])).toThrow(/duplicate|identity/i);
  });
});
