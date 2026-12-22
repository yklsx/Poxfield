import { describe, expect, it } from "vitest";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { COMMANDER_BRACKET_POLICY_SNAPSHOT } from "@/lib/workflow/phase5-policy";
import { createModule3Fixture, buildValidReviewPackage } from "./test-fixtures";
import { validateOnlineReviewV2 } from "../audit/review-audit";
import { buildFinalLedgerV2 } from "../audit/final-ledger-v2";
import { analyzeJointFeasibility } from "../feasibility/joint-feasibility";
import {
  aggregateDeckFeaturesV2,
  evaluateReadinessValue,
} from "../evaluation/feature-aggregate-v2";
import { assessBracketV2 } from "../evaluation/bracket-policy-v2";
import * as workflow from "../workflow-v2";
import * as reportWorkflow from "../../04-report/workflow-v2";
import { computeBracketAdjustmentLevers } from "../../04-report/report-compose-v2";
import { FEASIBILITY_POLICY_V1, ATTRIBUTION_POLICY_V1, BRACKET_RULE_POLICY_V2 } from "../policies";

function scenario(sourceFrame = false) {
  const { basic, advanced } = createModule3Fixture({ includeCombo: true }),
    ledger = buildFinalLedgerV2(
      advanced,
      validateOnlineReviewV2(basic, advanced, buildValidReviewPackage(basic, advanced)),
    ),
    feasibility = analyzeJointFeasibility(basic, advanced, ledger, FEASIBILITY_POLICY_V1),
    vector = aggregateDeckFeaturesV2(basic, advanced, ledger, feasibility, ATTRIBUTION_POLICY_V1);
  // Deliberately optimistic historical proxies are not new execution evidence.
  feasibility.planSpeedTier = "fast";
  for (const route of feasibility.comboFeasibilities) {
    route.earliestViableTurn = 1;
    route.typicalViableTurn = 1;
    route.fullDeploymentTurn = 1;
    route.status = "feasible";
  }
  vector.features.bestComboEarliestTurn = 1;
  vector.features.bestComboTypicalTurn = 1;
  vector.features.bestPlanTypicalTurn = 1;
  vector.features.bestPlanTurn7JointProbability = 1;
  vector.features.effectiveComboPressure = 1;
  const bind = () => {
    vector.readinessConsumption = evaluateReadinessValue({
      schemaVersion: "ReadinessValueInput@1",
      source: {
        snapshotHash: basic.snapshot.contentHash,
        ledgerHash: hash(ledger),
        sampledReportHash: hash("synthetic-starting-frame"),
        supportReportHash: null,
      },
      routes: advanced.knownCombos.routeGroups.routes.map((route) => ({
        routeId: route.routeId,
        eventId: "event:" + route.routeId,
        verdict: ledger.comboStatuses.some(
          (status) => status.routeId === route.routeId && status.finalVerdict === "accepted",
        )
          ? "accepted"
          : "unresolved",
        status: ledger.comboStatuses.some(
          (status) => status.routeId === route.routeId && status.finalVerdict === "accepted",
        )
          ? "estimated"
          : "not-accepted",
        measurementKind: sourceFrame ? "source-starting-frame" : "declared-component-budget",
        winRelevant: true,
        planClaimIds: [],
        windows: ledger.comboStatuses.some(
          (status) => status.routeId === route.routeId && status.finalVerdict === "accepted",
        )
          ? [5, 7, 10].map((turn) => ({ turn, mean: 1, low: 0.5, high: 1 }))
          : [],
        supportCases: [],
      })),
      plans: [],
    });
  };
  bind();
  const evaluate = (current = true) =>
    assessBracketV2(
      basic,
      ledger,
      feasibility,
      BRACKET_RULE_POLICY_V2,
      COMMANDER_BRACKET_POLICY_SNAPSHOT,
      null,
      vector,
      current,
    );
  return { basic, advanced, ledger, feasibility, vector, bind, evaluate };
}
describe("Bracket evidence after conditional readiness consumption", () => {
  it("offers explicit normal workflows while preserving the preceding declaration", () => {
    expect(workflow).toHaveProperty("REVIEW_WORKFLOW_V24");
    expect(reportWorkflow).toHaveProperty("REPORT_WORKFLOW_V16");
    expect(workflow.REVIEW_WORKFLOW_V24.nodes.find((node) => node.nodeId === "R-42")!.version).toBe(
      "2.4.0",
    );
    expect(workflow.REVIEW_WORKFLOW_V23.nodes.find((node) => node.nodeId === "R-42")!.version).toBe(
      "2.3.0",
    );
  });
  it("does not promote a component budget or old clocks into a verified early finish", () => {
    const f = scenario(),
      old = f.evaluate(false),
      current = f.evaluate();
    expect(old.hits.some((hit) => hit.rule === "two-card-combo-early")).toBe(true);
    expect(current.nodeVersion).toBe("2.4.0");
    expect(
      current.hits.some(
        (hit) => hit.rule === "two-card-combo-early" || hit.rule === "cedh-metagame-profile",
      ),
    ).toBe(false);
    expect(
      current.hits.some((hit) => String(hit.rule) === "two-card-combo-window-unquantified"),
    ).toBe(true);
    expect(current.gameplayBracket).toBeLessThan(4);
  });
  it("uses a bound source-frame deployment window only as a conditional setup reference", () => {
    const f = scenario(true),
      current = f.evaluate();
    expect(current.hits.some((hit) => String(hit.rule) === "two-card-combo-setup-early")).toBe(
      true,
    );
    expect(current.hits.some((hit) => hit.rule === "two-card-combo-early")).toBe(false);
    expect(current.hits.some((hit) => /conditional.*setup/i.test(hit.description))).toBe(true);
  });
  it("does not turn resource-only or externally dependent routes into winning-route tempo evidence", () => {
    for (const external of [false, true]) {
      const f = scenario(true);
      for (const row of f.feasibility.comboFeasibilities) {
        if (external) row.prerequisiteBucket = "external-opponent-dependent";
        else row.outletCategory = "repeatable-resource-needs-outlet";
      }
      const current = f.evaluate();
      expect(current.bracketTimingEvidence!.conditionalSetupReferences).toEqual([]);
      expect(current.hits.some((hit) => String(hit.rule) === "two-card-combo-setup-early")).toBe(
        false,
      );
    }
  });
  it("preserves the approved catalog classification floor without inventing a completion turn", () => {
    const f = scenario();
    for (const status of f.ledger.comboStatuses) status.bracketTag = "R";
    f.bind();
    const current = f.evaluate();
    expect(current.floorBracket).toBe(4);
    expect(current.hits.some((hit) => hit.description.includes("Ruthless"))).toBe(true);
    expect(
      current.hits.some((hit) => /deployable by|estimated deployment turn 1/.test(hit.description)),
    ).toBe(false);
  });
  it("retains adjustment guidance for a classified combo whose timing is unknown", () => {
    const f = scenario();
    for (const status of f.ledger.comboStatuses) status.bracketTag = "R";
    f.bind();
    const current = f.evaluate();
    const levers = computeBracketAdjustmentLevers(
      { publicSummary: { bracketAssessment: current } } as unknown as Parameters<
        typeof computeBracketAdjustmentLevers
      >[0],
      (ids) => ids.map((oracleId) => ({ oracleId, name: "Synthetic component" })),
    );
    expect(
      levers.some((lever) =>
        lever.affectedCards.some((card) =>
          f.ledger.comboStatuses[0].components.includes(card.oracleId),
        ),
      ),
    ).toBe(true);
  });
  it("never treats unresolved ledger routes as positive bracket evidence", () => {
    const f = scenario();
    for (const status of f.ledger.comboStatuses) status.finalVerdict = "unresolved";
    f.bind();
    const current = f.evaluate();
    expect(current.activeTwoCardComboCount).toBe(0);
  });
  it("requires the explicit bound receipt and rejects foreign ledger identity", () => {
    const f = scenario();
    f.vector.readinessConsumption!.source.ledgerHash = hash("foreign-ledger");
    expect(() => f.evaluate()).toThrow(/readiness|ledger|binding/i);
    delete f.vector.readinessConsumption;
    expect(() => f.evaluate()).toThrow(/readiness|receipt/i);
  });
});
