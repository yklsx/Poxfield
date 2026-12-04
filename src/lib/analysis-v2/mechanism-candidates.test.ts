import { describe, expect, it } from "vitest";
import { createSemanticArtifactHash } from "@/lib/workflow/semantic-cache";
import * as mechanisms from "./mechanism-candidates";

import { createMechanismFixture as fixture } from "./__fixtures__/mechanism-fixture";

const api = mechanisms;

describe("bounded causal mechanism hypotheses", () => {
  it("builds two causal pairs and a three-card package with all participant references", () => {
    const result = api.buildMechanismCandidates?.(fixture());
    expect(result).toMatchObject({ schemaVersion: "S21MechanismOutput@1", pairs: expect.any(Array), packages: [expect.objectContaining({ participantOracleIds: ["maker", "payoff", "sacrifice"] })] });
    expect(result?.pairs).toHaveLength(2);
    expect(JSON.stringify(result)).not.toMatch(/"(?:score|power|verified)"/);
  });
  it("does not create a pair merely because cards share a type or theme", () => {
    const input = fixture(); input.policy.rules = input.policy.rules.slice(0, 1).map((rule) => ({ ...rule, producerMethod: "mill" }));
    expect(api.buildMechanismCandidates?.(input)).toMatchObject({ pairs: [], packages: [] });
  });
  it("deduplicates equivalent reasons without increasing mechanism families", () => {
    const input = fixture(), original = api.buildMechanismCandidates?.(input);
    input.policy.rules.push({ ...input.policy.rules[0], ruleId: "same-token-reason" });
    const repeated = api.buildMechanismCandidates?.(input);
    expect(repeated?.pairs.map((pair) => pair.familyId)).toEqual(original?.pairs.map((pair) => pair.familyId));
    expect(repeated?.packages.map((pack) => pack.familyId)).toEqual(original?.packages.map((pack) => pack.familyId));
    expect(repeated?.pairs.flatMap((pair) => pair.links).some((link) => link.ruleIds.length === 2)).toBe(true);
  });
  it("validates full upstream hash, identities and evidence before searching", () => {
    const input = fixture();
    expect(() => api.buildMechanismCandidates?.({ ...input, s20OutputHash: "f".repeat(64) })).toThrow(/hash/i);
    input.s20Output.cards[0].abilities[0].evidenceLocators = ["invented"];
    input.s20OutputHash = createSemanticArtifactHash(input.s20Output);
    expect(() => api.buildMechanismCandidates?.(input)).toThrow();
  });
  it("keeps family identity stable under display names and source array ordering", () => {
    const first = fixture(), second = fixture();
    second.s20Input.facts.reverse().forEach((fact) => { fact.name = "Renamed display"; });
    second.s20Output.cards.reverse(); second.s20OutputHash = createSemanticArtifactHash(second.s20Output);
    expect(api.buildMechanismCandidates?.(second)?.pairs.map((pair) => pair.familyId)).toEqual(api.buildMechanismCandidates?.(first)?.pairs.map((pair) => pair.familyId));
  });
  it("separates deterministic selection caps from fail-fast search budgets", () => {
    const input = fixture();
    expect(api.buildMechanismCandidates?.({ ...input, policy: { ...input.policy, maximumPairs: 1, maximumPackages: 1 } })).toMatchObject({ pairs: [expect.anything()], packages: [expect.anything()], selection: { pairFamiliesFound: 2 } });
    expect(() => api.buildMechanismCandidates?.({ ...input, policy: { ...input.policy, maximumSearchOperations: 1 } })).toThrowError(expect.objectContaining({ code: "S21_SEARCH_BUDGET_EXCEEDED" }));
  });
  it("rejects a policy with no causal consumer predicate", () => {
    const input = fixture(); input.policy.rules[0].consumerCost = null as unknown as string;
    expect(() => api.buildMechanismCandidates?.(input)).toThrow();
  });
  it("can propose a bounded cycle without claiming infinite resources or a legal outlet", () => {
    const input = fixture();
    input.policy.rules.push({ ...input.policy.rules[0], ruleId: "payoff-to-cost", producerMethod: "deal-damage", producerResource: "life" });
    const result = api.buildMechanismCandidates?.(input);
    expect(result?.packages.some((pack) => pack.participantOracleIds.join(",") === "payoff,sacrifice")).toBe(true);
  });
  it("retains resource events caused by additional costs instead of reading only outputs", () => {
    const input = fixture();
    input.policy.rules.push({ ...input.policy.rules[1], ruleId: "sacrifice-cost-event", producerMethod: "sacrifice", producerResource: null as unknown as string });
    expect(api.buildMechanismCandidates(input).pairs.some((pair) => pair.links.some((link) => link.from.oracleId === "sacrifice" && link.to.oracleId === "payoff" && link.resource === "cost:sacrifice"))).toBe(true);
  });
});
