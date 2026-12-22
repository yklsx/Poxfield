import { describe, it, expect, beforeAll } from "vitest";
import {
  runReusableReviewWorkflow,
  reusableReviewOptions,
  reusableReviewHandoffSchema,
  REVIEW_REUSABLE_WORKFLOW_V1,
} from "../reusable-workflow-v1";
import {
  runReusableReportWorkflow,
  createReusableReportRegistry,
  REPORT_REUSABLE_WORKFLOW_V1,
} from "../../04-report/reusable-workflow-v1";
import { createWorkspaceArtifactReader } from "@/modules/data-foundation/semantics/compact-rules-reference";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { assertPlayerSafeProjection } from "../handoff";
import fixture from "../__fixtures__/reusable-flow-fixture.json";
type Params = Parameters<typeof runReusableReviewWorkflow>[0];
const params = {
  ...fixture,
  sampledWindows: {
    ...fixture.sampledWindows,
    reader: createWorkspaceArtifactReader(process.cwd()),
  },
  execution: { policyVersion: "SharedPolicyKernelExecution@1", maximumObservedNodes: 10000 },
} as unknown as Params;
describe("explicit reusable review and report declarations", () => {
  let review: Awaited<ReturnType<typeof runReusableReviewWorkflow>>,
    report: Awaited<ReturnType<typeof runReusableReportWorkflow>>;
  beforeAll(async () => {
    review = await runReusableReviewWorkflow(params);
    report = await runReusableReportWorkflow({
      basic: params.basic as Parameters<typeof runReusableReportWorkflow>[0]["basic"],
      advanced: params.advanced,
      reusableReviewHandoff: review.handoff,
      context: reusableReviewOptions(params),
    });
  }, 120000);
  it("runs the complete declared chains and retains execution evidence in the final internal handoff", () => {
    expect(review.executionOrder).toHaveLength(11);
    expect(report.executionOrder).toHaveLength(6);
    expect(report.handoff.reviewExecution).toEqual(review.handoff);
    expect(report.handoff.report.privacyVerifiedZeroLeaks).toBe(true);
    expect(
      REVIEW_REUSABLE_WORKFLOW_V1.edges.filter((e) => e.to === "M3-EXECUTION-HANDOFF"),
    ).toHaveLength(1);
    expect(
      REPORT_REUSABLE_WORKFLOW_V1.edges.filter((e) => e.to === "M4-EXECUTION-HANDOFF"),
    ).toHaveLength(1);
  });
  it("rejects provider execution and a missing explicit review artifact", () => {
    expect(() =>
      reusableReviewOptions({ ...params, reviewPackage: null } as unknown as Params),
    ).toThrow(/explicitly selected review artifact/);
  });
  it("rejects mechanically rebound cache counters during report source validation", () => {
    const h = structuredClone(review.handoff),
      p = h.execution.primary,
      r = p.windowExecutions.find((w) => w.receipt)!.receipt!;
    const rebind = (v: Record<string, unknown>, key: string) => {
      const body = { ...v };
      delete body[key];
      v[key] = hash(body);
    };
    r.observedNodes++;
    rebind(r, "executionHash");
    rebind(p, "bindingHash");
    rebind(h.execution, "bindingHash");
    rebind(h, "bindingHash");
    expect(reusableReviewHandoffSchema.safeParse(h).success).toBe(true);
    expect(() =>
      createReusableReportRegistry(reusableReviewOptions(params))
        .get("M4-EXECUTION-INPUT")!
        .execute(
          { basic: params.basic, advanced: params.advanced, reusableReviewHandoff: h },
          {} as never,
        ),
    ).toThrow(/recomputation/);
  }, 60000);
  it("keeps every player projection separate from raw execution metadata", () => {
    for (const value of [
      review.handoff.review.publicSummary,
      report.handoff.report.report,
      report.handoff.report.reportMarkdown,
      report.handoff.report.assistantPack,
    ]) {
      expect(() => assertPlayerSafeProjection(value)).not.toThrow();
      for (const key of [
        "executionWorkflow",
        "reusableSupport",
        "reusableWindows",
        "reviewExecution",
        "reportExecution",
        "reusableReviewHandoff",
        "reusableReportHandoff",
      ])
        for (const extra of [
          { [key]: "internal" },
          { text: JSON.stringify({ [key]: "internal" }) },
          { text: "D14ReusableSupportReport@1" },
          { text: "ReusableReviewHandoff@1" },
          { text: "ReusableReportHandoff@1" },
        ])
          expect(() => assertPlayerSafeProjection({ value, extra })).toThrow();
    }
  });
});
