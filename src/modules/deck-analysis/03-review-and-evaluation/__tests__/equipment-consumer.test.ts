import { describe, it, expect } from "vitest";
import * as review from "../workflow-v2";
import * as report from "../../04-report/workflow-v2";
import { createReviewedContextFixture } from "./review-context-fixtures";
import { assertPlayerSafeProjection } from "../handoff";
describe("complete equipment consumer declarations", () => {
  it("rejects nested and serialized equipment projection metadata in player output", () => {
    for (const key of [
      "protectionAttachmentReferences",
      "ProtectionAttachmentProjectionPolicy",
      "physicalProtectionCounters",
      "physicalProtectionHexproofUntilTurn",
    ]) {
      for (const extra of [
        { [key]: "internal" },
        { text: JSON.stringify({ [key]: "internal" }) },
        { text: "ProtectionAttachmentProjectionPolicy@1" },
      ])
        expect(() => assertPlayerSafeProjection({ extra }), key).toThrow();
    }
  });
  it("includes the independently bound equipment sources in a 100-card synthetic fixture", () => {
    const f = createReviewedContextFixture({
      withProtectionEquipment: ["Lightning Greaves", "Swiftfoot Boots"],
    } as never);
    expect(
      f.basic.cardFacts.filter((c) => ["Lightning Greaves", "Swiftfoot Boots"].includes(c.name)),
    ).toHaveLength(2);
    expect(f.basic.cardFacts.reduce((n, c) => n + c.quantity, 0)).toBe(100);
  });
  it("declares a complete review version for the new D14 and role producer", () => {
    expect(review).toHaveProperty("REVIEW_WORKFLOW_V41");
    expect(review).toHaveProperty("runReviewEvaluationWorkflowV41");
    const workflow = Reflect.get(review, "REVIEW_WORKFLOW_V41");
    for (const [id, version] of Object.entries({
      "D-14": "2.66.0",
      "R-40": "2.41.0",
      "R-41": "2.11.0",
      "R-43": "2.40.0",
      "M3-HANDOFF": "1.39.0",
    }))
      expect(workflow.nodes.find((n: { nodeId: string }) => n.nodeId === id)?.version).toBe(
        version,
      );
  });
  it("declares the corresponding report and assistant package version", () => {
    expect(report).toHaveProperty("REPORT_WORKFLOW_V33");
    expect(report).toHaveProperty("runReportAndAssistantPackageWorkflowV33");
    const workflow = Reflect.get(report, "REPORT_WORKFLOW_V33");
    expect(workflow.version).toBe("33.0.0");
    expect(workflow.nodes.find((n: { nodeId: string }) => n.nodeId === "P-52")?.version).toBe(
      "1.34.0",
    );
  });
});
