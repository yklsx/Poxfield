import { describe, expect, it } from "vitest";
import { createCandidatePlanFixture } from "./__fixtures__/candidate-plan-fixture";
import { createSemanticArtifactHash as hash } from "@/lib/workflow/semantic-cache";
import { analyzeSnapshotMana } from "@/lib/workflow/nodes/d12-mana-analysis";
import { z } from "zod";
import * as plan from "./candidate-plan";

describe("S-24 unreviewed candidate plans", () => {
  it("projects exact dependency, card and evidence identities into the model authoring schema", () => {
    const sample = createCandidatePlanFixture(), schema = plan.createCandidatePlanBatchSchema(sample.input);
    expect(schema.safeParse(sample.batch).success).toBe(true);
    sample.batch.phases[0].sourceClaimIds = ["invented"];
    expect(schema.safeParse(sample.batch).success).toBe(false);
    const requests = plan.buildCandidatePlanRequests(sample.input, { runId: "synthetic-plan", attempt: 1, gateLevel: 1, corpusVersion: "derived-mutation", corpusEntryId: "synthetic", workflowVersion: "plan@1", createdAt: "2026-10-31T00:00:00.000Z" });
    expect(hash(requests[0].artifact.outputJsonSchema)).toBe(hash(z.toJSONSchema(schema, { io: "input" })));
  });
  it("rejects changed snapshot mana fields even if D-12 is recomputed and rehashed", () => {
    const sample = createCandidatePlanFixture(); sample.input.mana.snapshot.mainboard[0].manaCost = "{9}";
    sample.input.mana.output = analyzeSnapshotMana(sample.input.mana.snapshot, sample.input.mana.policy); sample.input.mana.outputHash = hash(sample.input.mana.output);
    expect(() => plan.validateCandidatePlanInput(sample.input)).toThrow(/snapshot|identity|hash/i);
  });
  it("keeps all four phases, actual commander assessments, exact dependencies and source identities", () => {
    const sample = createCandidatePlanFixture(), before = hash(sample), output = plan.assembleCandidatePlanOutput(sample.input, [sample.batch]);
    expect(output.phases.map((phase) => phase.phase)).toEqual(["opening", "development", "conversion", "closing"]);
    expect(output.claims).toHaveLength(5); expect(output.claims.every((claim) => claim.status === "unreviewed")).toBe(true);
    expect(output.poolHash).toBe(sample.pool.poolHash); expect(output.snapshotHash).toBe(sample.pool.snapshotHash);
    expect(hash(sample)).toBe(before); expect(() => plan.validateCandidatePlanOutput(sample.input, output)).not.toThrow();
  });
  it("rejects omitted phases, commander assessments and unprovided evidence", () => {
    const sample = createCandidatePlanFixture(); sample.batch.phases.pop();
    expect(() => plan.assembleCandidatePlanOutput(sample.input, [sample.batch])).toThrow();
    const commander = createCandidatePlanFixture(); commander.batch.commanderDependencies = [];
    expect(() => plan.assembleCandidatePlanOutput(commander.input, [commander.batch])).toThrow(/commander/i);
    const evidence = createCandidatePlanFixture(); evidence.batch.phases[0].evidence[0].locators = ["face[0].oracleText#line:999"];
    expect(() => plan.assembleCandidatePlanOutput(evidence.input, [evidence.batch])).toThrow(/evidence|locator/i);
  });
  it("allows a negative producer candidate as an explicit hypothesis without accepting or rewriting it", () => {
    const sample = createCandidatePlanFixture(), rejected = sample.pool.claims.find((claim) => claim.producerVerdict === "rejected")!;
    sample.batch.phases[0].sourceClaimIds = [rejected.claimId];
    sample.batch.phases[0].subjectIds = rejected.subjectIds;
    sample.batch.phases[0].evidence = rejected.subjectIds.map((oracleId) => ({ oracleId, abilityIds: [], locators: ["face[0].typeLine"], ruleNumbers: [] }));
    const output = plan.assembleCandidatePlanOutput(sample.input, [sample.batch]);
    expect(output.phases[0].sourceClaimIds).toEqual([rejected.claimId]);
    expect(output.claims[0].status).toBe("unreviewed");
  });
  it("fails foreign dependencies, stale pools and recomputed-hash mana changes", () => {
    const foreign = createCandidatePlanFixture(); foreign.batch.phases[0].sourceClaimIds = ["invented"];
    expect(() => plan.assembleCandidatePlanOutput(foreign.input, [foreign.batch])).toThrow(/dependenc/i);
    const stale = createCandidatePlanFixture(); stale.input.poolHash = "0".repeat(64);
    expect(() => plan.validateCandidatePlanInput(stale.input)).toThrow(/pool/i);
    const mana = createCandidatePlanFixture(); mana.input.mana.output.landCount++; mana.input.mana.outputHash = hash(mana.input.mana.output);
    expect(() => plan.validateCandidatePlanInput(mana.input)).toThrow(/mana|deterministic/i);
  });
});
