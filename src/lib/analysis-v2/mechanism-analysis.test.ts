import { describe, expect, it } from "vitest";
import { createSemanticArtifactHash } from "@/lib/workflow/semantic-cache";
import { createMechanismFixture } from "./__fixtures__/mechanism-fixture";
import { buildMechanismCandidates } from "./mechanism-candidates";
import * as analysis from "./mechanism-analysis";

function fixture() {
  const candidateInput = createMechanismFixture(), candidates = buildMechanismCandidates(candidateInput);
  const input = { schemaVersion: "S22MechanismInput@1", candidateInput, candidates, candidateOutputHash: createSemanticArtifactHash(candidates), additionalRules: [] };
  const candidate = candidates.packages[0], locator = "face[0].oracleText#line:1";
  const evidence = candidate.participantOracleIds.map((oracleId) => ({ oracleId, locator }));
  const abilityRefs = candidate.participantOracleIds.map((oracleId) => ({ oracleId, abilityKey: "a0" }));
  const evaluation = {
    candidateId: candidate.candidateId, verdict: "supported", completeness: "value-engine", explanation: "Synthetic causal hypothesis.",
    participantRoles: candidate.participantOracleIds.map((oracleId) => ({ oracleId, roles: ["engine"], abilityKeys: ["a0"] })),
    links: candidate.links.map((_, i) => ({ linkKey: `l${i}`, verdict: "supported", explanation: "Synthetic link.", conditions: [], evidence })),
    stages: [{ stageKey: "s0", kind: "engine", abilityRefs, description: "Synthetic stage.", conditions: [], costs: [], evidence }],
    gaps: [], prerequisites: [], repeatability: { kind: "conditional", restrictions: [] },
    outlet: { kind: "none", abilityRefs: [], description: "No synthetic outlet asserted." }, evidence, ruleNumbers: [],
  };
  return { input, candidate, evaluation, batch: { schemaVersion: "S22MechanismBatch@1", evaluations: [evaluation] } };
}
const api = analysis;
const metadata = { runId: "synthetic-s22", attempt: 1, gateLevel: 1, corpusVersion: "synthetic", corpusEntryId: "synthetic", workflowVersion: "analysis-v2@1", createdAt: "2026-10-29T06:00:00.000Z" };

describe("mechanism analysis with complete participant evidence", () => {
  it("accepts a referenced multi-card evaluation without treating it as a score or verified combo", () => {
    const { input, candidate, batch } = fixture();
    expect(api.validateMechanismBatch?.(input, batch, [candidate.candidateId])).toEqual(batch);
  });
  it.each(["candidate", "participant", "ability", "locator", "link", "rule", "score"])("rejects an invalid %s domain", (domain) => {
    const { input, candidate, batch } = fixture(), changed = structuredClone(batch);
    const evaluation = changed.evaluations[0];
    if (domain === "candidate") evaluation.candidateId = "invented";
    if (domain === "participant") evaluation.participantRoles[0].oracleId = "invented";
    if (domain === "ability") evaluation.stages[0].abilityRefs[0].abilityKey = "a31";
    if (domain === "locator") evaluation.evidence[0].locator = "invented";
    if (domain === "link") evaluation.links[0].linkKey = "l3";
    if (domain === "rule") evaluation.ruleNumbers = ["118.9"] as never[];
    if (domain === "score") Object.assign(evaluation, { power: 9 });
    expect(() => api.validateMechanismBatch?.(input, changed, [candidate.candidateId])).toThrow();
  });
  it("requires all participants and all declared causal links even in a rejected evaluation", () => {
    const { input, candidate, batch } = fixture();
    const changed = structuredClone(batch); changed.evaluations[0].verdict = "rejected";
    changed.evaluations[0].evidence.pop();
    expect(() => api.validateMechanismBatch?.(input, changed, [candidate.candidateId])).toThrow(/participant|evidence/i);
    const missingLink = structuredClone(batch); missingLink.evaluations[0].links.pop();
    expect(() => api.validateMechanismBatch?.(input, missingLink, [candidate.candidateId])).toThrow(/link/i);
  });
  it("exports independent batch requests with exact candidate and evidence inventories", () => {
    const { input } = fixture();
    const requests = api.buildS22MechanismRequests?.(input, metadata);
    expect(requests).toHaveLength(2);
    expect(requests?.[0].artifact).toMatchObject({ nodeId: "S-22", nodeVersion: "4.0.0", modelSnapshot: "gpt-6-luna", outputSchemaVersion: "S22MechanismBatch@1" });
    expect(JSON.stringify(requests?.[0].artifact)).toMatch(/evidenceInventory/);
  });
  it("refuses missing evaluations during full assembly", () => {
    const { input, batch } = fixture();
    expect(() => api.assembleS22MechanismOutput?.(input, [batch])).toThrow(/complete|missing|identit/i);
  });
  it("verifies exact upstream hashes instead of accepting modified candidate facts", () => {
    const { input, candidate, batch } = fixture();
    expect(() => api.validateMechanismBatch?.({ ...input, candidateOutputHash: "f".repeat(64) }, batch, [candidate.candidateId])).toThrow(/hash/i);
  });
  it("validates the complete node output and recomputes shared-component metadata", () => {
    const { input, evaluation } = fixture();
    const all = [...input.candidates.pairs, ...input.candidates.packages];
    const batches = all.map((candidate) => ({ schemaVersion: "S22MechanismBatch@1", evaluations: [{
      ...evaluation, candidateId: candidate.candidateId,
      participantRoles: evaluation.participantRoles.filter((role) => candidate.participantOracleIds.includes(role.oracleId)),
      links: candidate.links.map((link, i) => ({ ...evaluation.links[0], linkKey: `l${i}`, evidence: evaluation.evidence.filter((ref) => [link.from.oracleId, link.to.oracleId].includes(ref.oracleId)) })),
      stages: [], evidence: evaluation.evidence.filter((ref) => candidate.participantOracleIds.includes(ref.oracleId)),
    }] }));
    const output = api.assembleS22MechanismOutput(input, batches);
    expect(api.createMechanismOutputSchema(input).parse(output)).toEqual(output);
    expect(api.validateMechanismOutput(input, output)).toEqual(output);
    expect(() => api.validateMechanismOutput(input, { ...output, sharedComponentUses: [] })).toThrow(/metadata|assembly/i);
    expect(() => api.validateMechanismOutput(input, { ...output, evaluations: output.evaluations.slice(1) })).toThrow(/complete|missing|identit/i);
  });
  it("returns a declared empty output only when deterministic candidates are empty", () => {
    const candidateInput = createMechanismFixture();
    for (const rule of candidateInput.policy.rules) rule.producerMethod = "exile";
    const candidates = buildMechanismCandidates(candidateInput);
    const input = { schemaVersion: "S22MechanismInput@1", candidateInput, candidates, candidateOutputHash: createSemanticArtifactHash(candidates), additionalRules: [] };
    const output = api.assembleS22MechanismOutput(input, []);
    expect(output.requiresGeneration).toBe(false);
    expect(api.validateMechanismOutput(input, output)).toEqual(output);
    expect(api.buildS22MechanismRequests(input, metadata)).toEqual([]);
  });
});
