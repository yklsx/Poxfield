import type { LoadedDeckCorpusEntry } from "@/lib/deck-corpus";
import type { CardFactProfile } from "@/lib/workflow/contracts";

export function selectCorpusEntriesForLlm(
  entries: readonly LoadedDeckCorpusEntry[],
  ids: readonly string[],
): LoadedDeckCorpusEntry[] {
  return ids.map((id) => {
    const entry = entries.find((candidate) => candidate.id === id);
    if (!entry) throw new Error(`Unknown Corpus entry ${id}.`);
    return entry;
  });
}

const PHASE3_GATE_SIZES = new Set([20, 50, 100]);

export type Phase3GateRequest = {
  nodeId: "S-20";
  gate: 20 | 50 | 100;
  corpusEntryId: string;
};

export type S22GateRequest = {
  gate: 20 | 50 | 100;
  corpusEntryId: string;
  upstreamFixturePath: string;
  upstreamInputHash: string;
};

export type A30GateRequest = {
  gate: 20 | 50 | 100;
  corpusEntryId: string;
  s20FixturePath: string;
  s20InputHash: string;
  s22FixturePath: string;
  s22InputHash: string;
};

export function parseS22GateRequest(argv: readonly string[]): S22GateRequest {
  const allowed = new Set(["--gate", "--deck", "--upstream-fixture", "--upstream-input-hash"]);
  const values = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 2) {
    const key = argv[index];
    const value = argv[index + 1];
    if (!key?.startsWith("--") || !value || values.has(key)) {
      throw new Error("S-22 gate requires unique --gate, --deck, --upstream-fixture, and --upstream-input-hash arguments.");
    }
    if (!allowed.has(key)) throw new Error(`Unknown S-22 gate argument ${key}.`);
    values.set(key, value);
  }
  const gate = Number(values.get("--gate"));
  if (!PHASE3_GATE_SIZES.has(gate)) throw new Error("--gate must be 20, 50, or 100.");
  const corpusEntryId = values.get("--deck");
  if (!corpusEntryId) throw new Error("--deck is required.");
  const upstreamFixturePath = values.get("--upstream-fixture");
  if (!upstreamFixturePath) throw new Error("--upstream-fixture is required.");
  const upstreamInputHash = values.get("--upstream-input-hash");
  if (!upstreamInputHash || !/^[a-f0-9]{64}$/.test(upstreamInputHash)) {
    throw new Error("--upstream-input-hash must be a SHA-256 hash.");
  }
  return {
    gate: gate as 20 | 50 | 100,
    corpusEntryId,
    upstreamFixturePath,
    upstreamInputHash,
  };
}

export function parseA30GateRequest(argv: readonly string[]): A30GateRequest {
  const allowed = new Set([
    "--gate",
    "--deck",
    "--s20-fixture",
    "--s20-input-hash",
    "--s22-fixture",
    "--s22-input-hash",
  ]);
  const values = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 2) {
    const key = argv[index];
    const value = argv[index + 1];
    if (!key?.startsWith("--") || !value || values.has(key)) {
      throw new Error("A-30 gate requires unique frozen S-20 and S-22 fixture arguments.");
    }
    if (!allowed.has(key)) throw new Error(`Unknown A-30 gate argument ${key}.`);
    values.set(key, value);
  }
  const gate = Number(values.get("--gate"));
  if (!PHASE3_GATE_SIZES.has(gate)) throw new Error("--gate must be 20, 50, or 100.");
  const corpusEntryId = values.get("--deck");
  if (!corpusEntryId) throw new Error("--deck is required.");
  const s20FixturePath = values.get("--s20-fixture");
  if (!s20FixturePath) throw new Error("--s20-fixture is required.");
  const s22FixturePath = values.get("--s22-fixture");
  if (!s22FixturePath) throw new Error("--s22-fixture is required.");
  const s20InputHash = values.get("--s20-input-hash");
  if (!s20InputHash || !/^[a-f0-9]{64}$/.test(s20InputHash)) {
    throw new Error("--s20-input-hash must be a SHA-256 hash.");
  }
  const s22InputHash = values.get("--s22-input-hash");
  if (!s22InputHash || !/^[a-f0-9]{64}$/.test(s22InputHash)) {
    throw new Error("--s22-input-hash must be a SHA-256 hash.");
  }
  return {
    gate: gate as 20 | 50 | 100,
    corpusEntryId,
    s20FixturePath,
    s20InputHash,
    s22FixturePath,
    s22InputHash,
  };
}

export function parsePhase3GateRequest(argv: readonly string[]): Phase3GateRequest {
  const values = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 2) {
    const key = argv[index];
    const value = argv[index + 1];
    if (!key?.startsWith("--") || !value || values.has(key)) {
      throw new Error("Phase 3 gate requires unique --node, --gate, and --deck arguments.");
    }
    if (!new Set(["--node", "--gate", "--deck"]).has(key)) {
      throw new Error(`Unknown Phase 3 gate argument ${key}.`);
    }
    values.set(key, value);
  }
  const nodeId = values.get("--node");
  if (nodeId !== "S-20") throw new Error("The current independent gate runner supports only S-20.");
  const gate = Number(values.get("--gate"));
  if (!PHASE3_GATE_SIZES.has(gate)) throw new Error("--gate must be 20, 50, or 100.");
  const corpusEntryId = values.get("--deck");
  if (!corpusEntryId) throw new Error("--deck is required.");
  return { nodeId, gate: gate as 20 | 50 | 100, corpusEntryId };
}

export type Phase3GateExecutionRequest = {
  gateRequest: Phase3GateRequest;
  executionKind: "provider-api" | "codex-agent-fixture";
  gateLevel: 2 | 3 | 4 | 5;
  runId?: string;
};

export type S22GateExecutionRequest = {
  gateRequest: S22GateRequest;
  executionKind: "provider-api" | "codex-agent-fixture";
  gateLevel: 2 | 3 | 4 | 5;
  runId?: string;
};

export type A30GateExecutionRequest = {
  gateRequest: A30GateRequest;
  executionKind: "provider-api" | "codex-agent-fixture";
  gateLevel: 2 | 3 | 4 | 5;
  runId?: string;
};

function splitGateExecutionArguments(argv: readonly string[]): {
  coreArguments: string[];
  executionValues: Map<string, string>;
} {
  const executionKeys = new Set(["--execution", "--gate-level", "--run-id"]);
  const coreArguments: string[] = [];
  const executionValues = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 2) {
    const key = argv[index];
    const value = argv[index + 1];
    if (!key?.startsWith("--") || !value) {
      throw new Error("Phase 3 gate arguments must be key-value pairs.");
    }
    if (executionKeys.has(key)) {
      if (executionValues.has(key)) throw new Error(`Duplicate Phase 3 gate argument ${key}.`);
      executionValues.set(key, value);
    } else {
      coreArguments.push(key, value);
    }
  }
  return { coreArguments, executionValues };
}

function gateExecutionFields(
  gate: 20 | 50 | 100,
  executionValues: Map<string, string>,
): Omit<Phase3GateExecutionRequest, "gateRequest"> {
  const executionKind = executionValues.get("--execution") ?? "provider-api";
  if (executionKind !== "provider-api" && executionKind !== "codex-agent-fixture") {
    throw new Error("--execution must be provider-api or codex-agent-fixture.");
  }
  const defaultGateLevel = gate === 20 ? 2 : gate === 50 ? 3 : 4;
  const gateLevel = Number(executionValues.get("--gate-level") ?? defaultGateLevel);
  if (![2, 3, 4, 5].includes(gateLevel)) throw new Error("--gate-level must be 2, 3, 4, or 5.");
  const expectedSize = gateLevel === 2 ? 20 : gateLevel === 3 ? 50 : 100;
  if (gate !== expectedSize) {
    throw new Error(`Gate ${gateLevel} requires a ${expectedSize}-card selection.`);
  }
  const runId = executionValues.get("--run-id");
  if (runId && !/^[A-Za-z0-9._-]+$/.test(runId)) {
    throw new Error("--run-id must be one safe artifact path segment.");
  }
  return {
    executionKind,
    gateLevel: gateLevel as 2 | 3 | 4 | 5,
    ...(runId ? { runId } : {}),
  };
}

export function parsePhase3GateExecutionRequest(
  argv: readonly string[],
): Phase3GateExecutionRequest {
  const { coreArguments, executionValues } = splitGateExecutionArguments(argv);
  const gateRequest = parsePhase3GateRequest(coreArguments);
  return { gateRequest, ...gateExecutionFields(gateRequest.gate, executionValues) };
}

export function parseS22GateExecutionRequest(argv: readonly string[]): S22GateExecutionRequest {
  const { coreArguments, executionValues } = splitGateExecutionArguments(argv);
  const gateRequest = parseS22GateRequest(coreArguments);
  return { gateRequest, ...gateExecutionFields(gateRequest.gate, executionValues) };
}

export function parseA30GateExecutionRequest(argv: readonly string[]): A30GateExecutionRequest {
  const { coreArguments, executionValues } = splitGateExecutionArguments(argv);
  const gateRequest = parseA30GateRequest(coreArguments);
  return { gateRequest, ...gateExecutionFields(gateRequest.gate, executionValues) };
}

export function selectPhase3GateFacts(
  facts: readonly CardFactProfile[],
  size: number,
): CardFactProfile[] {
  if (!PHASE3_GATE_SIZES.has(size)) {
    throw new Error("Phase 3 gate size must be 20, 50, or 100.");
  }
  const ordered = [...facts].sort((left, right) => left.oracleId.localeCompare(right.oracleId));
  if (size === 100) return ordered;
  if (facts.length < size) {
    throw new Error(`Phase 3 gate requested ${size} cards, but the deck has only ${facts.length}.`);
  }
  const selected = new Map<string, CardFactProfile>();
  const add = (fact: CardFactProfile | undefined): void => {
    if (fact && selected.size < size) selected.set(fact.oracleId, fact);
  };

  for (const fact of ordered.filter(({ zone }) => zone === "command")) add(fact);
  const representatives = [
    (fact: CardFactProfile) => fact.faces.length > 1,
    (fact: CardFactProfile) => fact.faces.some((face) => face.cardTypes.includes("Land")),
    (fact: CardFactProfile) => fact.faces.every((face) =>
      !face.oracleText?.trim() && face.abilityLines.length === 0),
    (fact: CardFactProfile) => fact.faces.reduce((sum, face) => sum + face.abilityLines.length, 0) >= 3,
  ];
  for (const matches of representatives) {
    add(ordered.find((fact) => !selected.has(fact.oracleId) && matches(fact)));
  }
  for (const fact of ordered) add(fact);
  return [...selected.values()];
}
