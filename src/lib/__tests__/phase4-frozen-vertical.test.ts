import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  comboFeasibilityResultSchema,
  conflictResolutionResultSchema,
  criticResultSchema,
  gamePlanGraphSchema,
} from "@/lib/workflow/phase4-contracts";
import {
  validatePhase3GateFixtureIntegrity,
  type SemanticInvocationSuccess,
} from "@/lib/workflow/semantic-invocation-records";

function load(nodeId: "S-23" | "S-24" | "A-31" | "A-32"): SemanticInvocationSuccess {
  const fixturePath = path.join(
    process.cwd(),
    ".runtime", "phase4-gates", "codex-agent-fixture", nodeId, "5",
    "enduring-enchantments-cmm.json",
  );
  return validatePhase3GateFixtureIntegrity(
    JSON.parse(fs.readFileSync(fixturePath, "utf8")) as unknown,
  ).invocation;
}

describe("Phase 4 frozen Luna vertical chain", () => {
  it("reuses the exact Gate 5 DTOs from S-23 through A-32 without a new model call", () => {
    const s23 = load("S-23");
    const s24 = load("S-24");
    const a31 = load("A-31");
    const a32 = load("A-32");

    const comboFeasibility = comboFeasibilityResultSchema.parse(
      (s23.parsedOutput as { comboFeasibility: unknown }).comboFeasibility,
    );
    const gamePlan = gamePlanGraphSchema.parse(
      (s24.parsedOutput as { gamePlan: unknown }).gamePlan,
    );
    const criticResult = criticResultSchema.parse(
      (a31.parsedOutput as { criticResult: unknown }).criticResult,
    );
    const conflictResolution = conflictResolutionResultSchema.parse(
      (a32.parsedOutput as { conflictResolution: unknown }).conflictResolution,
    );

    expect((s24.input as { verifiedCombos: unknown }).verifiedCombos).toEqual(
      comboFeasibility.evaluations.filter(({ verdict }) => verdict === "verified"),
    );
    expect((a31.input as { comboFeasibility: unknown }).comboFeasibility).toEqual(comboFeasibility);
    expect((a31.input as { gamePlan: unknown }).gamePlan).toEqual(gamePlan);
    expect((a32.input as { criticResult: unknown }).criticResult).toEqual(criticResult);
    expect(conflictResolution.ledger.coverage.total).toBe(criticResult.claimInventory.length);
    expect([s23, s24, a31, a32].every(({ executionKind }) => executionKind === "codex-agent-fixture"))
      .toBe(true);
  });
});
