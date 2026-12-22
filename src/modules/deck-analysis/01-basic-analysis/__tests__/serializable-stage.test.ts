import { describe, it, expect, beforeAll } from "vitest";
import { randomUUID } from "node:crypto";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { SqliteWorkflowStore } from "@/lib/workflow/sqlite-store";
import { compileWorkflow, executeWorkflow, FrozenClock } from "@/lib/workflow/engine";
import { collectIntrinsicFacts } from "@/lib/analysis-v2/intrinsic-semantics/contracts";
import { extractCardFactsV2 } from "@/modules/data-foundation/card-facts-v2";
import { createBasicV9EquipmentProtectionRegistry } from "../workflow-v2";
import * as serial from "../serializable-workflow-v2";
import { assertPlayerSafeProjection } from "../../03-review-and-evaluation/handoff";
import fixture from "../../03-review-and-evaluation/__fixtures__/reusable-flow-fixture.json";
const basic = fixture.basic,
  raw = {
    snapshot: basic.snapshot,
    cardFacts: basic.cardFacts,
    intrinsicCapabilities: basic.intrinsicCapabilities,
    semanticDependenciesBySource: {},
  },
  old = createBasicV9EquipmentProtectionRegistry();
function syntheticSources() {
  const commander = {
    ...basic.snapshot.commanders[0],
    oracleId: "transport-commander",
    name: "Transport Commander",
    quantity: 1,
    manaCost: "{G}",
    manaValue: 1,
    colors: ["G"],
    colorIdentity: ["G"],
    producedMana: [],
    typeLine: "Legendary Creature — Elf",
    oracleText: null,
    keywords: [],
    faceData: [
      {
        name: "Transport Commander",
        manaCost: "{G}",
        typeLine: "Legendary Creature — Elf",
        oracleText: null,
        colors: ["G"],
        power: "1",
        toughness: "1",
        loyalty: null,
      },
    ],
  };
  const land = {
    ...commander,
    oracleId: "transport-land",
    name: "Transport Land",
    zone: "main",
    quantity: 99,
    manaCost: null,
    manaValue: 0,
    colors: [],
    typeLine: "Basic Land — Forest",
    producedMana: ["G"],
    power: null,
    toughness: null,
    faceData: [
      {
        name: "Transport Land",
        manaCost: null,
        typeLine: "Basic Land — Forest",
        oracleText: null,
        colors: [],
        power: null,
        toughness: null,
        loyalty: null,
      },
    ],
  };
  const snapshot = {
    ...basic.snapshot,
    commanders: [commander],
    mainboard: [land],
    contentHash: hash([commander, land]),
  };
  // Empty synthetic profiles test transport, not product semantic generation or acceptance.
  const intrinsicCapabilities = {
    ...basic.intrinsicCapabilities,
    cards: collectIntrinsicFacts(extractCardFactsV2(snapshot as never, "1.2.0")).map((facts) => {
      const profile = {
        schemaVersion: "RuleAlignedIntrinsicProfile@3",
        oracleId: facts.oracleId,
        abilities: [],
        ruleProcedures: [],
        unmodeledLines: [],
      };
      return {
        oracleId: facts.oracleId,
        sourceId: "synthetic-transport-test",
        factsHash: hash(facts),
        semanticKey: hash({ oracleId: facts.oracleId }),
        profileHash: hash(profile),
        profile,
        profileSchemaVersion: profile.schemaVersion,
        grammarVersion: "rule-aligned-declarations@1",
        producerVersion: "S-20@10.5.0",
        auditVersion: "A-30@7.5.0",
        abilities: [],
        ruleProcedures: [],
      };
    }),
  };
  return { snapshot, intrinsicCapabilities };
}
describe("explicit JSON-safe basic stage transport", () => {
  let legacy: Record<string, unknown>;
  beforeAll(async () => {
    legacy = await old.get("B-01")!.execute(raw, {} as never);
  });
  it("preserves subtype entries and binds them in the serialized stage identity", async () => {
    const registry = serial.createBasicV9SerializableRegistry(),
      b01 = registry.get("B-01")!,
      stage = await b01.execute(raw, {} as never),
      restored = JSON.parse(JSON.stringify(stage));
    expect(() => b01.validateOutput!(raw, restored)).not.toThrow();
    expect(hash(stage)).toBe(hash(restored));
    const forged = structuredClone(restored);
    forged.basicStage.effectiveSubtypesByOracle.entries[0][1] = ["UnexpectedSubtype"];
    expect(hash(forged)).not.toBe(hash(stage));
    expect(() => b01.validateOutput!(raw, forged)).toThrow();
  });
  it("retains the source calculation after stage serialization through D12 and B02", async () => {
    const registry = serial.createBasicV9SerializableRegistry(),
      wire = JSON.parse(JSON.stringify(await registry.get("B-01")!.execute(raw, {} as never))),
      newMana = await registry
        .get("D-12")!
        .execute({ snapshot: basic.snapshot, ...wire }, {} as never),
      oldMana = await old
        .get("D-12")!
        .execute({ snapshot: basic.snapshot, ...legacy }, {} as never);
    expect(newMana).toEqual(oldMana);
    const parents = {
      snapshot: basic.snapshot,
      cardFacts: basic.cardFacts,
      intrinsicCapabilities: basic.intrinsicCapabilities,
      validation: basic.validation,
      cardScores: null,
    };
    expect(
      await registry.get("B-02")!.execute({ ...parents, ...wire, ...newMana }, {} as never),
    ).toEqual(await old.get("B-02")!.execute({ ...parents, ...legacy, ...oldMana }, {} as never));
  });
  it("rejects legacy unencoded Maps and duplicate transport identities", async () => {
    const registry = serial.createBasicV9SerializableRegistry();
    expect(() =>
      registry.get("D-12")!.execute({ snapshot: basic.snapshot, ...legacy }, {} as never),
    ).toThrow();
    const wire = JSON.parse(JSON.stringify(await registry.get("B-01")!.execute(raw, {} as never)));
    wire.basicStage.effectiveSubtypesByOracle.entries.push(
      wire.basicStage.effectiveSubtypesByOracle.entries[0],
    );
    expect(() => serial.decodeBasicStage(wire.basicStage)).toThrow();
  });
  it("rejects lossy runtime values and noncanonical subtype ordering", () => {
    const native = legacy.basicStage as Parameters<typeof serial.encodeBasicStage>[0];
    for (const value of [new Map(), new Set(), Infinity, NaN, BigInt(1), () => 1])
      expect(() => serial.encodeBasicStage({ ...native, unsupported: value } as never)).toThrow();
    const encoded = serial.encodeBasicStage(native);
    encoded.effectiveSubtypesByOracle.entries.reverse();
    expect(() => serial.decodeBasicStage(encoded)).toThrow();
  });
  it("blocks nested and serialized transport credentials from player projections", () => {
    for (const value of [
      { nested: { stageEncoding: "BasicStageEncoding@1" } },
      { note: "EffectiveSubtypeEntries@1" },
      { note: "BasicStageEncoding@1" },
      { note: '{"effectiveSubtypesByOracle":{"entries":[]}}' },
    ])
      expect(() => assertPlayerSafeProjection(value)).toThrow();
  });
  it("validates the restored checkpoint from the actual SQLite store", async () => {
    const registry = serial.createBasicV9SerializableRegistry(),
      node = registry.get("B-01")!,
      output = await node.execute(raw, {} as never),
      runId = randomUUID(),
      at = new Date().toISOString(),
      store = new SqliteWorkflowStore(
        ".runtime/analysis-v2/basic-stage-transport-tests/" + runId + ".sqlite",
      );
    try {
      await store.start({
        runId,
        workflowId: "basic-stage-transport-test",
        workflowVersion: "1.0.0",
        mode: "node-test",
        targetNodeId: "B-01",
        sourceKind: "text",
        status: "running",
        startedAt: at,
      });
      await store.put({
        runId,
        sequence: 1,
        result: {
          status: "success",
          nodeId: "B-01",
          nodeVersion: node.manifest.version,
          runId,
          attempt: 1,
          inputHash: hash(raw),
          outputHash: hash(output),
          output,
          claims: [],
          issues: [],
          dependencies: {},
          metrics: { startedAt: at, finishedAt: at, durationMs: 0, cache: "bypass" },
        },
      });
      const saved = (await store.list(runId))[0].result;
      if (saved.status !== "success") throw Error("Missing checkpoint");
      expect(hash(saved.output)).toBe(hash(output));
      expect(() => node.validateOutput!(raw, saved.output)).not.toThrow();
    } finally {
      store.close();
    }
  });
  it("executes and explicitly replays the complete declaration through SQLite", async () => {
    const { snapshot, intrinsicCapabilities } = syntheticSources(),
      registry = serial.createBasicV9SerializableRegistry(),
      compiled = compileWorkflow(serial.BASIC_WORKFLOW_V9_SERIALIZABLE, registry),
      at = "2026-11-24T00:00:00Z",
      store = new SqliteWorkflowStore(
        ".runtime/analysis-v2/basic-stage-transport-tests/" + randomUUID() + ".sqlite",
      );
    expect(registry.get("D-12")!.manifest.inputSchema).toContain("BasicExtractedStageV2@16");
    const inputs = {
      snapshot,
      draft: {
        name: snapshot.name,
        commanders: snapshot.commanders,
        mainboard: snapshot.mainboard,
        source: snapshot.source,
        unresolvedCardNames: [],
        ambiguousCardNames: [],
      },
      commanderPolicy: {
        version: snapshot.policyVersion,
        format: "commander",
        effectiveFrom: "2026-01-01T00:00:00Z",
        effectiveThrough: null,
        deckSize: 100,
        maximumCommanders: 2,
        bannedOracleIds: [],
      },
      evaluatedAt: at,
      extractorVersion: "1.2.0",
      intrinsicCapabilities,
      semanticDependenciesBySource: {},
      manaModel: "producer-aware",
      manaPolicyVersion: "mana-v2@2.3.0",
      cardScores: null,
    };
    try {
      const services = { clock: new FrozenClock(at), runs: store, checkpoints: store },
        first = await executeWorkflow(compiled, inputs, services),
        replay = await executeWorkflow(compiled, inputs, services, {
          replayFrom: { runId: first.runId, nodeId: "B-02" },
        });
      expect(first.status).toBe("success");
      expect(Object.keys(first.nodeResults)).toHaveLength(5);
      expect(replay.values.basicHandoff).toEqual(first.values.basicHandoff);
      expect(replay.nodeResults["B-01"].metrics.cache).toBe("hit");
      expect(replay.nodeResults["D-12"].metrics.cache).toBe("hit");
    } finally {
      store.close();
    }
  });
});
