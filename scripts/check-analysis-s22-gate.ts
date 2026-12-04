import fs from "node:fs";
import { z } from "zod";
import { runIndependentAnalysisGate } from "./lib/independent-analysis-gate";
import { createSemanticArtifactHash } from "../src/lib/workflow/semantic-cache";
import { hashLuna6Bytes } from "../src/lib/workflow/luna6-agent-artifacts";
import { readFrozenNode } from "../src/lib/analysis-v2/frozen-node";
import { selectS20FrozenAdapter, s22FrozenAdapter } from "../src/lib/analysis-v2/frozen-adapters";
import { buildMechanismCandidates } from "../src/lib/analysis-v2/mechanism-candidates";
import { S21_MECHANISM_POLICY } from "../src/lib/analysis-v2/mechanism-policy";
import { buildS22MechanismRequests, S22_MECHANISM_MANIFEST, S22_MECHANISM_POLICY, validateMechanismInput } from "../src/lib/analysis-v2/mechanism-analysis";
import { S20_ABILITY_POLICY_V3 } from "../src/lib/analysis-v2/s20-abilities-v3";

runIndependentAnalysisGate({
  adapter: s22FrozenAdapter, promptVersion: S22_MECHANISM_POLICY.promptVersion, policyVersion: S22_MECHANISM_POLICY.version,
  taxonomyVersion: S20_ABILITY_POLICY_V3.taxonomyVersion, schemaVersion: S22_MECHANISM_MANIFEST.outputSchema, workflowVersion: "workflow-analysis-v2@1",
  sourceFiles: [
    "scripts/check-analysis-s22-gate.ts", "scripts/lib/independent-analysis-gate.ts",
    "src/lib/analysis-v2/mechanism-candidates.ts", "src/lib/analysis-v2/mechanism-policy.ts", "src/lib/analysis-v2/mechanism-analysis.ts", "src/lib/analysis-v2/frozen-node.ts", "src/lib/analysis-v2/frozen-adapters.ts", "src/lib/analysis-v2/agent-response-writer.ts",
    "src/lib/analysis-v2/ability-contracts.ts", "src/lib/analysis-v2/ability-methods.ts", "src/lib/analysis-v2/s20-abilities.ts", "src/lib/analysis-v2/s20-abilities-v2.ts", "src/lib/analysis-v2/s20-abilities-v3.ts", "src/lib/analysis-v2/rule-evidence.ts", "src/lib/analysis-v2/gate-progression.ts",
    "src/lib/workflow/luna6-agent-artifacts.ts", "src/lib/workflow/luna6-gate-attempt.ts", "src/lib/workflow/semantic-invocation-records.ts", "src/lib/workflow/semantic-cache.ts", "src/lib/workflow/role-taxonomy.ts", "src/lib/workflow/contracts.ts",
  ],
  requiredTests: ["src/lib/analysis-v2/mechanism-candidates.test.ts", "src/lib/analysis-v2/mechanism-analysis.test.ts", "src/lib/analysis-v2/frozen-node.test.ts", "src/lib/analysis-v2/agent-response-writer.test.ts", "src/lib/analysis-v2/gate-progression.test.ts", "src/lib/__tests__/luna6-agent-artifacts.test.ts", "src/lib/__tests__/luna6-gate-attempt.test.ts"],
  loadSource: (file, gateLevel) => {
    const packet = z.object({ schemaVersion: z.literal("S22FrozenInputSource@1"), corpusVersion: z.string(), corpusEntryId: z.string(), cardDataVersion: z.string(), rulesVersion: z.string(), rulesSha256: z.string(),
      upstream: z.object({ fixturePath: z.string(), fixtureSha256: z.string(), receiptPath: z.string(), receiptSha256: z.string(), nodeId: z.literal("S-20"), nodeVersion: z.enum(["5.2.0", "5.3.0", "5.4.0"]), inputHash: z.string(), outputHash: z.string(), executionKind: z.literal("codex-agent-fixture"), modelSnapshot: z.literal("gpt-6-luna") }).strict(),
      nodeInput: z.unknown(), nodeInputHash: z.string(),
    }).passthrough().parse(JSON.parse(fs.readFileSync(file, "utf8")));
    if (createSemanticArtifactHash(packet.nodeInput) !== packet.nodeInputHash) throw new Error("Explicit S-22 input source hash mismatch.");
    const source = readFrozenNode({ ...packet.upstream, read: (name) => fs.readFileSync(name, "utf8"), exists: fs.existsSync, adapter: selectS20FrozenAdapter(packet.upstream.nodeVersion) });
    if (source.fixtureSha256 !== packet.upstream.fixtureSha256 || hashLuna6Bytes(fs.readFileSync(packet.upstream.receiptPath, "utf8")) !== packet.upstream.receiptSha256 || source.invocation.inputHash !== packet.upstream.inputHash || source.outputHash !== packet.upstream.outputHash) throw new Error("S-22 explicit upstream byte/input/output binding mismatch.");
    const first = source.requests[0];
    if (first.corpusVersion !== packet.corpusVersion || first.corpusEntryId !== packet.corpusEntryId || first.cardDataVersion !== packet.cardDataVersion || source.input.rules.version !== packet.rulesVersion || source.input.rules.sourceSha256 !== packet.rulesSha256) throw new Error("S-22 source metadata does not match its frozen upstream.");
    const context = validateMechanismInput(packet.nodeInput);
    const candidateInput = z.object({ s20Input: z.unknown(), s20Output: z.unknown(), policy: z.unknown() }).passthrough().parse(context.input.candidateInput);
    if (createSemanticArtifactHash(candidateInput.s20Input) !== source.invocation.inputHash || createSemanticArtifactHash(candidateInput.s20Output) !== source.outputHash || createSemanticArtifactHash(candidateInput.policy) !== createSemanticArtifactHash(S21_MECHANISM_POLICY)) throw new Error("S-22 input does not consume the exact declared upstream/policy.");
    let input = context.input;
    if (gateLevel === 1) {
      // Minimal structural review uses the same frozen 20-card source, with an explicit smaller hypothesis budget.
      const candidateInput = { schemaVersion: "S21MechanismInput@1", s20Input: source.input, s20Output: source.output, s20OutputHash: source.outputHash,
        policy: { ...S21_MECHANISM_POLICY, version: `${S21_MECHANISM_POLICY.version}:gate1-structural@1`, maximumPairs: 1, maximumPackages: 1 },
      };
      const candidates = buildMechanismCandidates(candidateInput);
      input = validateMechanismInput({ ...input, candidateInput, candidates, candidateOutputHash: createSemanticArtifactHash(candidates) }).input;
    }
    return { input, corpusVersion: packet.corpusVersion, corpusEntryId: packet.corpusEntryId, cardDataVersion: packet.cardDataVersion, rulesVersion: packet.rulesVersion, rulesSha256: packet.rulesSha256 };
  },
  buildRequests: buildS22MechanismRequests,
  evidenceReferences: (input) => validateMechanismInput(input).s20Input.facts.flatMap((fact) => fact.faces.flatMap((face) => face.abilityLines.map((line) => ({ sourceId: fact.oracleId, locator: line.evidence.locator })))),
}).catch((error) => { process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`); process.exitCode = 1; });
