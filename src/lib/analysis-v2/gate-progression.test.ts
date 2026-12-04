import { describe, expect, it } from "vitest";
import * as progression from "./gate-progression";

const track = { nodeId: "S-20", nodeVersion: "5.0.0", promptVersion: "prompt@1", schemaVersion: "output@1", policyVersion: "policy@1", taxonomyVersion: "taxonomy@1", corpusVersion: "corpus@1", cardDataVersion: "cards@1", rulesVersion: "rules@1", rulesSha256: "a".repeat(64), workflowVersion: "analysis-v2@1", modelSnapshot: "gpt-6-luna", reasoningEffort: "high", sourceHashes: [{ path: "src/lib/analysis-v2/s20-abilities.ts", sha256: "b".repeat(64) }] };
const api = progression;
const receipt = (gateLevel: number, change = {}) => ({ schemaVersion: "Luna6GateReceipt@1", gateLevel, trackHash: api.luna6TrackHash?.(track), status: "passed", corpusEntryId: gateLevel === 5 ? "deck-b" : "deck-a", evidencePath: `.runtime/agent-gates/S-20/5.0.0/gate-${gateLevel}.json`, evidenceSha256: "c".repeat(64), ...change });

describe("independent Luna node Gate progression", () => {
  it("allows only the immediate next Gate after a complete matching track", () => {
    expect(api.luna6TrackHash?.(track)).toMatch(/^[a-f0-9]{64}$/);
    expect(api.assertLuna6GateProgression?.({ track, gateLevel: 1, corpusEntryId: "deck-a", receipts: [receipt(0)] })).toBeUndefined();
    expect(api.assertLuna6GateProgression?.({ track, gateLevel: 5, corpusEntryId: "deck-b", receipts: [0, 1, 2, 3, 4].map((gate) => receipt(gate)) })).toBeUndefined();
  });
  it.each([
    { receipts: [] }, { receipts: [receipt(0), receipt(0)] },
    { receipts: [receipt(0, { status: "failed" })] },
    { receipts: [receipt(0, { trackHash: "d".repeat(64) })] },
    { receipts: [receipt(0, { evidencePath: "../outside.json" })] },
  ])("rejects missing, duplicate, failed or unrelated evidence %#", (change) => {
    expect(() => api.assertLuna6GateProgression?.({ track, gateLevel: 1, corpusEntryId: "deck-a", ...change })).toThrow();
  });
  it("does not allow model or provenance changes to reuse earlier Gates", () => {
    for (const changed of [{ modelSnapshot: "gpt-5.6-luna" }, { promptVersion: "prompt@2" }, { cardDataVersion: "cards@2" }, { rulesSha256: "d".repeat(64) }, { sourceHashes: [{ path: track.sourceHashes[0].path, sha256: "d".repeat(64) }] }]) {
      expect(() => api.assertLuna6GateProgression?.({ track: { ...track, ...changed }, gateLevel: 1, corpusEntryId: "deck-a", receipts: [receipt(0)] })).toThrow();
    }
  });
  it("requires the 20/50/full Gates to use the same deck and Gate 5 a different full deck", () => {
    expect(() => api.assertLuna6GateProgression?.({ track, gateLevel: 4, corpusEntryId: "different", receipts: [0, 1, 2, 3].map((gate) => receipt(gate)) })).toThrow(/deck/i);
    expect(() => api.assertLuna6GateProgression?.({ track, gateLevel: 5, corpusEntryId: "deck-a", receipts: [0, 1, 2, 3, 4].map((gate) => receipt(gate)) })).toThrow(/different/i);
  });
  it("will not rerun an already passed Gate as a new lucky attempt", () => {
    expect(() => api.assertLuna6GateProgression?.({ track, gateLevel: 1, corpusEntryId: "deck-a", receipts: [receipt(0), receipt(1)] })).toThrow(/passed|next/i);
  });
});
