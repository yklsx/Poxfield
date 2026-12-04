import { describe, expect, it } from "vitest";
import type { CardFactProfile } from "@/lib/workflow/contracts";
import * as selection from "@/lib/llm-corpus-selection";

function fact(oracleId: string, options: {
  zone?: "command" | "main";
  faces?: number;
  land?: boolean;
  blank?: boolean;
  abilities?: number;
} = {}): CardFactProfile {
  const faces = Array.from({ length: options.faces ?? 1 }, (_, faceIndex) => ({
    faceIndex,
    oracleText: options.blank ? null : "Fixture rules text.",
    cardTypes: options.land ? ["Land"] : ["Creature"],
    abilityLines: Array.from({ length: options.abilities ?? (options.blank ? 0 : 1) }, (_, lineIndex) => ({
      lineIndex,
      text: `Ability ${lineIndex}`,
      evidence: { sourceId: oracleId, locator: `face[${faceIndex}].oracleText#line:${lineIndex + 1}` },
    })),
  }));
  return { oracleId, zone: options.zone ?? "main", faces } as unknown as CardFactProfile;
}

function corpusFacts(): CardFactProfile[] {
  return [
    fact("commander", { zone: "command", abilities: 2 }),
    fact("double-faced", { faces: 2 }),
    fact("land", { land: true }),
    fact("blank", { blank: true }),
    fact("complex", { abilities: 4 }),
    ...Array.from({ length: 55 }, (_, index) => fact(`ordinary-${String(index).padStart(2, "0")}`)),
  ];
}

describe("Phase 3 online gate card selection", () => {
  it("selects a stable representative 20-card Gate 2 sample", () => {
    const select = (selection as unknown as {
      selectPhase3GateFacts?: (facts: CardFactProfile[], size: number) => CardFactProfile[];
    }).selectPhase3GateFacts;
    expect(select).toBeTypeOf("function");
    if (!select) return;

    const selected = select(corpusFacts(), 20).map(({ oracleId }) => oracleId);
    expect(selected).toHaveLength(20);
    expect(selected).toEqual(expect.arrayContaining([
      "commander", "double-faced", "land", "blank", "complex",
    ]));
    expect(select([...corpusFacts()].reverse(), 20).map(({ oracleId }) => oracleId)).toEqual(selected);
  });

  it("makes the 50-card Gate 3 sample a strict superset of Gate 2", () => {
    const gate20 = selection.selectPhase3GateFacts(corpusFacts(), 20).map(({ oracleId }) => oracleId);
    const gate50 = selection.selectPhase3GateFacts(corpusFacts(), 50).map(({ oracleId }) => oracleId);

    expect(gate50).toHaveLength(50);
    expect(gate20.every((oracleId) => gate50.includes(oracleId))).toBe(true);
  });

  it("treats Gate 4 as every unique fact in a complete 100-card deck", () => {
    const uniqueFacts = corpusFacts();

    expect(selection.selectPhase3GateFacts(uniqueFacts, 100)).toEqual(
      [...uniqueFacts].sort((left, right) => left.oracleId.localeCompare(right.oracleId)),
    );
  });

  it("rejects unsupported or unavailable gate sizes", () => {
    expect(() => selection.selectPhase3GateFacts(corpusFacts(), 19)).toThrow(/20, 50, or 100/);
    expect(() => selection.selectPhase3GateFacts(corpusFacts().slice(0, 40), 50)).toThrow(/only 40/);
  });

  it("parses one explicit single-node gate request without defaults", () => {
    const parse = (selection as unknown as {
      parsePhase3GateRequest?: (argv: string[]) => unknown;
    }).parsePhase3GateRequest;
    expect(parse).toBeTypeOf("function");
    if (!parse) return;
    expect(parse(["--node", "S-20", "--gate", "20", "--deck", "eldrazi-unbound-cmm"]))
      .toEqual({ nodeId: "S-20", gate: 20, corpusEntryId: "eldrazi-unbound-cmm" });
    expect(() => parse(["--node", "S-20", "--gate", "20"]))
      .toThrow(/--deck/);
    expect(() => parse(["--node", "S-22", "--gate", "20", "--deck", "deck-a"]))
      .toThrow(/S-20/);
  });

  it("binds a Luna execution to an explicit semantic gate and stable continuation run", () => {
    const parse = (selection as unknown as {
      parsePhase3GateExecutionRequest?: (argv: string[]) => unknown;
    }).parsePhase3GateExecutionRequest;
    expect(parse).toBeTypeOf("function");
    if (!parse) return;
    expect(parse([
      "--node", "S-20", "--gate", "20", "--deck", "eldrazi-unbound-cmm",
      "--execution", "codex-agent-fixture", "--gate-level", "2", "--run-id", "run-s20-g2",
    ])).toEqual({
      gateRequest: { nodeId: "S-20", gate: 20, corpusEntryId: "eldrazi-unbound-cmm" },
      executionKind: "codex-agent-fixture",
      gateLevel: 2,
      runId: "run-s20-g2",
    });
    expect(() => parse([
      "--node", "S-20", "--gate", "20", "--deck", "deck-a",
      "--execution", "codex-agent-fixture", "--gate-level", "3",
    ])).toThrow(/Gate 3.*50/i);
    expect(() => parse([
      "--node", "S-20", "--gate", "20", "--deck", "deck-a",
      "--execution", "codex-agent-fixture", "--gate-level", "2", "--run-id", "../escape",
    ])).toThrow(/run-id/i);
  });

  it("requires S-22 to name one frozen upstream fixture and its expected input hash", () => {
    const inputHash = "a".repeat(64);
    expect(selection.parseS22GateRequest([
      "--gate", "20",
      "--deck", "eldrazi-unbound-cmm",
      "--upstream-fixture", ".runtime/phase3-gates/S-20/20/eldrazi-unbound-cmm.json",
      "--upstream-input-hash", inputHash,
    ])).toEqual({
      gate: 20,
      corpusEntryId: "eldrazi-unbound-cmm",
      upstreamFixturePath: ".runtime/phase3-gates/S-20/20/eldrazi-unbound-cmm.json",
      upstreamInputHash: inputHash,
    });
    expect(() => selection.parseS22GateRequest([
      "--gate", "20", "--deck", "eldrazi-unbound-cmm",
    ])).toThrow(/upstream-fixture/i);
  });

  it("parses an S-22 Luna execution without changing its frozen upstream selection", () => {
    const parse = selection.parseS22GateExecutionRequest;
    const inputHash = "a".repeat(64);
    expect(parse([
      "--gate", "50",
      "--deck", "eldrazi-unbound-cmm",
      "--upstream-fixture", ".runtime/phase3-gates/codex-agent-fixture/S-20/2/deck.json",
      "--upstream-input-hash", inputHash,
      "--execution", "codex-agent-fixture",
      "--gate-level", "3",
      "--run-id", "s22-g3-luna",
    ])).toEqual({
      gateRequest: {
        gate: 50,
        corpusEntryId: "eldrazi-unbound-cmm",
        upstreamFixturePath: ".runtime/phase3-gates/codex-agent-fixture/S-20/2/deck.json",
        upstreamInputHash: inputHash,
      },
      executionKind: "codex-agent-fixture",
      gateLevel: 3,
      runId: "s22-g3-luna",
    });
    expect(() => parse([
      "--gate", "50", "--deck", "deck-a",
      "--upstream-fixture", "fixture.json", "--upstream-input-hash", inputHash,
      "--execution", "codex-agent-fixture", "--gate-level", "2", "--run-id", "s22-g2",
    ])).toThrow(/Gate 2.*20/i);
  });

  it("requires A-30 to bind both frozen upstream fixtures and their input hashes", () => {
    const s20InputHash = "a".repeat(64);
    const s22InputHash = "b".repeat(64);
    expect(selection.parseA30GateExecutionRequest([
      "--gate", "20",
      "--deck", "eldrazi-unbound-cmm",
      "--s20-fixture", ".runtime/phase3-gates/codex-agent-fixture/S-20/2/deck.json",
      "--s20-input-hash", s20InputHash,
      "--s22-fixture", ".runtime/phase3-gates/codex-agent-fixture/S-22/2/deck.json",
      "--s22-input-hash", s22InputHash,
      "--execution", "codex-agent-fixture",
      "--gate-level", "2",
      "--run-id", "a30-g2-luna",
    ])).toEqual({
      gateRequest: {
        gate: 20,
        corpusEntryId: "eldrazi-unbound-cmm",
        s20FixturePath: ".runtime/phase3-gates/codex-agent-fixture/S-20/2/deck.json",
        s20InputHash,
        s22FixturePath: ".runtime/phase3-gates/codex-agent-fixture/S-22/2/deck.json",
        s22InputHash,
      },
      executionKind: "codex-agent-fixture",
      gateLevel: 2,
      runId: "a30-g2-luna",
    });
    expect(() => selection.parseA30GateExecutionRequest([
      "--gate", "20", "--deck", "deck-a",
      "--s20-fixture", "s20.json", "--s20-input-hash", s20InputHash,
    ])).toThrow(/s22-fixture/i);
  });
});
