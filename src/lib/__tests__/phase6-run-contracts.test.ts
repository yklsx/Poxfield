import { describe, expect, it } from "vitest";
import { createWorkflowRunRequestSchema } from "@/lib/workflow/run-contracts";

describe("Phase 6 run contracts", () => {
  it("requires recommendation constraints with name-only candidates for the Phase 6 runtime workflow", () => {
    const base = {
      workflowId: "workflow-v1-phase6-report" as const,
      source: { kind: "text" as const, name: "Deck", text: "1 Commander" },
    };
    expect(createWorkflowRunRequestSchema.safeParse(base).success).toBe(false);
    expect(createWorkflowRunRequestSchema.parse({
      ...base,
      recommendationConstraints: {
        schemaVersion: "RecommendationConstraintsRequest@1",
        maximumCardPriceUsd: null,
        protectedOracleIds: [],
        candidateAdditions: [{ name: "Candidate" }],
      },
    }).recommendationConstraints).toMatchObject({ schemaVersion: "RecommendationConstraintsRequest@1" });
  });

  it("rejects client-supplied candidate identity and legality facts", () => {
    const parsed = createWorkflowRunRequestSchema.safeParse({
      workflowId: "workflow-v1-phase6-report",
      source: { kind: "text", name: "Deck", text: "1 Commander" },
      recommendationConstraints: {
        schemaVersion: "RecommendationConstraintsRequest@1",
        maximumCardPriceUsd: null,
        protectedOracleIds: [],
        candidateAdditions: [{
          name: "Candidate",
          oracleId: "spoofed-id",
          colorIdentity: [],
          commanderLegal: true,
          priceUsd: 0,
        }],
      },
    });

    expect(parsed.success).toBe(false);
  });
});
