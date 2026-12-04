import { createSemanticArtifactHash as hash } from "@/lib/workflow/semantic-cache";
import { analyzeSnapshotMana } from "@/lib/workflow/nodes/d12-mana-analysis";
import { createOnlineSourceFixture, createDerivedSnapshot } from "./online-source-fixture";
import { collectAnalysisCandidatePool } from "../analysis-candidate-pool";

/** Fixed synthetic planning scenario only; none of its statements are model evidence. */
export function createCandidatePlanFixture() {
  const sources = createOnlineSourceFixture(), pool = collectAnalysisCandidatePool(sources);
  const snapshot = createDerivedSnapshot(pool.facts);
  const policy = { version: "synthetic-mana@1", model: "land-only" as const }, output = analyzeSnapshotMana(snapshot, policy);
  const input = { schemaVersion: "S24CandidatePlanInput@1", sources, poolHash: pool.poolHash, mana: { snapshot, policy, output, outputHash: hash(output) } };
  const contextClaim = pool.claims.find((claim) => claim.kind === "context")!;
  const statement = { description: "Derived-mutation plan statement.", sourceClaimIds: [contextClaim.claimId], subjectIds: contextClaim.subjectIds,
    evidence: contextClaim.subjectIds.map((oracleId) => ({ oracleId, abilityIds: [], locators: ["face[0].typeLine"], ruleNumbers: [] })), conditions: [], limitations: ["Synthetic only."] };
  const batch = { schemaVersion: "S24CandidatePlanBatch@1", phases: ["opening", "development", "conversion", "closing"].map((phase) => ({ ...structuredClone(statement), phase })), paths: [],
    commanderDependencies: pool.facts.filter((fact) => fact.zone === "command").map((fact) => ({ ...structuredClone(statement), subjectIds: [...new Set([...statement.subjectIds, fact.oracleId])], evidence: [...new Set([...statement.subjectIds, fact.oracleId])].map((oracleId) => ({ oracleId, abilityIds: [], locators: ["face[0].typeLine"], ruleNumbers: [] })), commanderOracleId: fact.oracleId, role: "color-identity", needsBattlefieldPresence: false, recovery: "Synthetic unknown recovery." })), playPatterns: [] };
  return { input, pool, batch };
}
