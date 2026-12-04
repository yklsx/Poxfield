import { describe, expect, it } from "vitest";
import type { ResolvedDeckCard } from "@/lib/workflow/contracts";
import {
  FrozenClock,
  InMemoryCheckpointStore,
  InMemoryRunStore,
  compileWorkflow,
  executeWorkflow,
} from "@/lib/workflow/engine";

async function loadWorkflowV1() {
  try {
    return await import("@/lib/workflow/workflow-v1");
  } catch {
    return null;
  }
}

function card(overrides: Partial<ResolvedDeckCard> & Pick<ResolvedDeckCard, "oracleId" | "name">): ResolvedDeckCard {
  return {
    quantity: 1,
    manaValue: 1,
    manaCost: "{1}",
    colors: [],
    colorIdentity: [],
    producedMana: [],
    typeLine: "Artifact",
    oracleText: null,
    keywords: [],
    layout: "normal",
    power: null,
    toughness: null,
    loyalty: null,
    legalities: { commander: "legal" },
    faceData: [],
    ...overrides,
  };
}

const leader = card({
  oracleId: "leader-id",
  name: "Test Leader",
  manaValue: 2,
  manaCost: "{2}",
  typeLine: "Legendary Creature — Construct",
  power: "2",
  toughness: "2",
});
const wastes = card({
  oracleId: "wastes-id",
  name: "Wastes",
  manaValue: 0,
  manaCost: null,
  producedMana: ["C"],
  typeLine: "Basic Land — Wastes",
  oracleText: "{T}: Add {C}.",
});

const baseInput = {
  sourceInput: {
    kind: "text" as const,
    name: "Tiny Deck",
    text: "Commander\n1 Test Leader\nMainboard\n1 Wastes",
  },
  cardDataVersion: "cards-v1",
  commanderPolicy: {
    version: "policy-v1",
    format: "commander" as const,
    effectiveFrom: "2026-01-01T00:00:00.000Z",
    effectiveThrough: null,
    deckSize: 2,
    maximumCommanders: 1,
    bannedOracleIds: [],
  },
  evaluatedAt: "2026-08-18T00:00:00.000Z",
  snapshotCreatedAt: "2026-08-18T00:00:00.000Z",
  dataVersions: { cardData: "cards-v1", commanderPolicy: "policy-v1" },
  cardFactExtractorVersion: "card-facts-v1",
  manaPolicy: { version: "mana-policy-v1", model: "land-only" as const },
  oracleTagDataVersion: "oracle-tags-v1",
};

const oracleTagRepository = {
  version: "oracle-tags-v1",
  getByOracleIds: (oracleIds: string[]) => new Map(oracleIds.map((oracleId) => [oracleId, []])),
};

describe("workflow-v1 deterministic foundation", () => {
  it("runs D-10, D-11@2, and D-12 in one parallel level after I-04", async () => {
    const workflow = await loadWorkflowV1();
    expect(workflow).not.toBeNull();
    if (!workflow) return;

    const cards = new Map([[leader.name, leader], [wastes.name, wastes]]);
    const registry = workflow.createWorkflowV1Registry({
      cardRepository: {
        version: "cards-v1",
        resolve: (names: string[]) => names.map((name) => ({ inputName: name, card: cards.get(name) ?? null, ambiguous: false })),
      },
      oracleTagRepository,
    });
    const compiled = compileWorkflow(workflow.DETERMINISTIC_WORKFLOW_V1, registry);
    expect(compiled.levels).toEqual([
      ["I-01"], ["I-02"], ["I-03"], ["I-04"], ["D-10", "D-11", "D-12"],
    ]);

    const result = await executeWorkflow(compiled, baseInput, {
      clock: new FrozenClock("2026-08-18T00:00:00.000Z"),
      checkpoints: new InMemoryCheckpointStore(),
      runs: new InMemoryRunStore(),
      dependencyVersions: {
        cardData: "cards-v1",
        commanderPolicy: "policy-v1",
        oracleTags: "oracle-tags-v1",
      },
    });

    expect(result.values.snapshot).toMatchObject({ name: "Tiny Deck", cardDataVersion: "cards-v1" });
    expect(result.values.cardFacts).toHaveLength(2);
    expect(result.values.manaAnalysis).toMatchObject({ landCount: 1 });
    expect(result.values.oracleTagClassifications).toMatchObject({
      oracleTagDataVersion: "oracle-tags-v1",
      untaggedOracleIds: ["leader-id", "wastes-id"],
    });
    expect(Object.keys(result.nodeResults)).toEqual(expect.arrayContaining(["I-01", "I-02", "I-03", "I-04", "D-10", "D-11", "D-12"]));
  });

  it("fails at I-02 on an unresolved card and never creates a snapshot", async () => {
    const workflow = await loadWorkflowV1();
    expect(workflow).not.toBeNull();
    if (!workflow) return;

    const registry = workflow.createWorkflowV1Registry({
      cardRepository: {
        version: "cards-v1",
        resolve: (names: string[]) => names.map((name) => ({ inputName: name, card: name === leader.name ? leader : null, ambiguous: false })),
      },
      oracleTagRepository,
    });
    const compiled = compileWorkflow(workflow.DETERMINISTIC_WORKFLOW_V1, registry);
    const checkpoints = new InMemoryCheckpointStore();

    await expect(executeWorkflow(compiled, baseInput, {
      clock: new FrozenClock("2026-08-18T00:00:00.000Z"),
      checkpoints,
      runs: new InMemoryRunStore(),
    })).rejects.toMatchObject({ nodeId: "I-02", issue: { code: "UNRESOLVED_CARDS" } });
  });

  it("fails at I-03 for an invalid deck and does not execute deterministic analysis", async () => {
    const workflow = await loadWorkflowV1();
    expect(workflow).not.toBeNull();
    if (!workflow) return;

    const cards = new Map([[leader.name, leader], [wastes.name, wastes]]);
    const registry = workflow.createWorkflowV1Registry({
      cardRepository: {
        version: "cards-v1",
        resolve: (names: string[]) => names.map((name) => ({ inputName: name, card: cards.get(name) ?? null, ambiguous: false })),
      },
      oracleTagRepository,
    });
    const compiled = compileWorkflow(workflow.DETERMINISTIC_WORKFLOW_V1, registry);
    const checkpoints = new InMemoryCheckpointStore();
    let failedRunId = "";
    try {
      await executeWorkflow(compiled, {
        ...baseInput,
        commanderPolicy: { ...baseInput.commanderPolicy, deckSize: 100 },
      }, {
        clock: new FrozenClock("2026-08-18T00:00:00.000Z"),
        checkpoints,
        runs: new InMemoryRunStore(),
      });
    } catch (error) {
      expect(error).toMatchObject({ nodeId: "I-03", issue: { code: "DECK_INVALID" } });
      failedRunId = (error as { runId: string }).runId;
    }

    expect((await checkpoints.list(failedRunId)).map((entry) => entry.result.nodeId)).toEqual(["I-01", "I-02", "I-03"]);
  });

  it("fails at D-12 when the policy requests an unsupported mana model", async () => {
    const workflow = await loadWorkflowV1();
    expect(workflow).not.toBeNull();
    if (!workflow) return;

    const cards = new Map([[leader.name, leader], [wastes.name, wastes]]);
    const registry = workflow.createWorkflowV1Registry({
      cardRepository: {
        version: "cards-v1",
        resolve: (names: string[]) => names.map((name) => ({ inputName: name, card: cards.get(name) ?? null, ambiguous: false })),
      },
      oracleTagRepository,
    });
    const compiled = compileWorkflow(workflow.DETERMINISTIC_WORKFLOW_V1, registry);

    await expect(executeWorkflow(compiled, {
      ...baseInput,
      manaPolicy: { version: "future-policy", model: "producer-aware" },
    }, {
      clock: new FrozenClock("2026-08-18T00:00:00.000Z"),
      checkpoints: new InMemoryCheckpointStore(),
      runs: new InMemoryRunStore(),
    })).rejects.toMatchObject({ nodeId: "D-12", issue: { code: "MANA_MODEL_UNSUPPORTED" } });
  });
});
