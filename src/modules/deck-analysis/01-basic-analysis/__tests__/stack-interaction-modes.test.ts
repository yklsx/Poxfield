import { describe, expect, it } from "vitest";
import * as roles from "../roles/role-evidence";
import counterFixture from "../../03-review-and-evaluation/__fixtures__/route-support-fixture.json";
import freeFixture from "../../03-review-and-evaluation/__fixtures__/free-payment-fixture.json";
import stackFixture from "../../03-review-and-evaluation/__fixtures__/d14-node-fixture.json";
import mislabelFixture from "../__fixtures__/role-mislabel-fixture.json";
import realFactorFixture from "../__fixtures__/stack-factor-fixture.json";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import * as basicWorkflows from "../workflow-v2";
import { basicAnalysisHandoffV9Schema } from "../basic-v2";
import { collectIntrinsicFacts } from "@/lib/analysis-v2/intrinsic-semantics/contracts";
import { extractCardFactsV2 } from "@/modules/data-foundation/card-facts-v2";
import type { ResolvedDeckCard, ResolvedDeckSnapshot } from "@/lib/workflow/contracts";
import {
  compileWorkflow,
  executeWorkflow,
  FrozenClock,
  InMemoryCheckpointStore,
  InMemoryRunStore,
} from "@/lib/workflow/engine";

type Input = Parameters<typeof roles.buildRoleEvidence>[0];
const input = { cardFacts: [], intrinsicCapabilities: { cards: [] } } as unknown as Input;
for (const source of [
  counterFixture,
  freeFixture,
  stackFixture.basic,
  realFactorFixture,
  ...["Reprieve", "Subtlety", "Deflecting Swat", "Spellskite"].map(
    (name) => mislabelFixture.cases[name as keyof typeof mislabelFixture.cases].input,
  ),
]) {
  for (const fact of source.cardFacts) {
    if (input.cardFacts.some((card) => card.oracleId === fact.oracleId)) continue;
    const card = source.intrinsicCapabilities.cards.find((card) => card.oracleId === fact.oracleId);
    if (card) {
      input.cardFacts.push(structuredClone(fact) as Input["cardFacts"][number]);
      input.intrinsicCapabilities.cards.push(
        structuredClone(card) as Input["intrinsicCapabilities"]["cards"][number],
      );
    }
  }
}
const project = () => {
  expect(roles).toHaveProperty("projectStackInteractionModes");
  return roles.projectStackInteractionModes(input);
};
const mode = (name: string) =>
  project().find(
    (mode) => mode.oracleId === input.cardFacts.find((card) => card.name === name)!.oracleId,
  )!;
// Rules-only cost counterfactual, never a generated product profile or Gate.
function taxed(expression: string) {
  project();
  const value = structuredClone(input),
    fact = value.cardFacts.find((card) => card.name === "Counterspell")!,
    card = value.intrinsicCapabilities.cards.find((card) => card.oracleId === fact.oracleId)!,
    ability = card.profile.abilities[0];
  if (!("instructions" in ability) || !("statement" in ability.instructions[0]))
    throw new Error("Missing unit instruction");
  ability.instructions[0].statement =
    "Counter target spell unless its controller pays " + expression + ".";
  fact.faces[0].oracleText = ability.instructions[0].statement;
  const line = fact.faces[0].abilityLines[0];
  line.text = ability.instructions[0].statement;
  line.evidence.excerpt = line.text;
  card.profileHash = hash(card.profile);
  card.semanticKey = hash({ executionKind: "unit-tax-reference", profileHash: card.profileHash });
  for (const binding of card.abilities)
    binding.definitionId =
      "intrinsic:" +
      hash({
        semanticKey: card.semanticKey,
        profileHash: card.profileHash,
        key: binding.key,
        pointer: binding.pointer,
      });
  return roles.projectStackInteractionModes(value).find((mode) => mode.oracleId === fact.oracleId)!;
}

describe("stack interaction factors", () => {
  it("runs the stack-role producer in the declared basic workflow and rejects a forged mode", async () => {
    expect(basicWorkflows).toHaveProperty("BASIC_WORKFLOW_V9_STACK");
    expect(basicWorkflows).toHaveProperty("createBasicV9StackRegistry");
    // A legal synthetic 100-card deck, with one unchanged prepared counter.
    const preparedFact = input.cardFacts.find((card) => card.name === "Dispel")!,
      face = preparedFact.faces[0];
    const makeCard = (
      oracleId: string,
      name: string,
      typeLine: string,
      cost: string | null,
      quantity: number,
      text: string,
    ): ResolvedDeckCard => ({
      oracleId,
      name,
      typeLine,
      manaCost: cost,
      manaValue: cost ? 1 : 0,
      quantity,
      oracleText: text,
      layout: "normal",
      colors: ["U"],
      colorIdentity: ["U"],
      producedMana: typeLine.includes("Land") ? ["U"] : [],
      keywords: [],
      power: typeLine.includes("Creature") ? "1" : null,
      toughness: typeLine.includes("Creature") ? "1" : null,
      loyalty: null,
      legalities: { commander: "legal" },
      faceData: [
        {
          name,
          typeLine,
          manaCost: cost,
          oracleText: text,
          colors: ["U"],
          power: typeLine.includes("Creature") ? "1" : null,
          toughness: typeLine.includes("Creature") ? "1" : null,
          loyalty: null,
        },
      ],
    });
    const commander = makeCard(
        "synthetic-stack-commander",
        "Synthetic Commander",
        "Legendary Creature — Wizard",
        "{U}",
        1,
        "",
      ),
      source = makeCard(
        preparedFact.oracleId,
        preparedFact.name,
        face.typeLine,
        face.manaCost,
        1,
        face.oracleText ?? "",
      ),
      land = makeCard(
        "synthetic-stack-island",
        "Synthetic Island",
        "Basic Land — Island",
        null,
        98,
        "",
      ),
      draft = {
        name: "Synthetic Stack Workflow",
        commanders: [commander],
        mainboard: [source, land],
        source: { kind: "text" as const },
        unresolvedCardNames: [],
        ambiguousCardNames: [],
      },
      snapshot: ResolvedDeckSnapshot = {
        snapshotId: "snapshot:" + hash(draft),
        contentHash: hash(draft),
        name: draft.name,
        commanders: [{ ...commander, zone: "command" }],
        mainboard: [source, land].map((card) => ({ ...card, zone: "main" })),
        source: draft.source,
        cardDataVersion: "synthetic-stack-data@1",
        policyVersion: "synthetic-stack-commander@1",
        dataVersions: {
          cardData: "synthetic-stack-data@1",
          commanderPolicy: "synthetic-stack-commander@1",
        },
        createdAt: "2026-12-08T00:00:00Z",
      },
      facts = collectIntrinsicFacts(extractCardFactsV2(snapshot, "1.3.0"));
    const cards = [commander, source, land].map((card) => {
      if (card.oracleId === source.oracleId)
        return structuredClone(
          input.intrinsicCapabilities.cards.find(
            (profile) => profile.oracleId === source.oracleId,
          )!,
        );
      const profile = {
        schemaVersion: "RuleAlignedIntrinsicProfile@3",
        oracleId: card.oracleId,
        abilities: [],
        ruleProcedures: [],
        unmodeledLines: [],
      };
      return {
        oracleId: card.oracleId,
        sourceId: "synthetic-stack-unit",
        factsHash: hash(facts.find((fact) => fact.oracleId === card.oracleId)),
        semanticKey: hash({ unit: card.oracleId }),
        profileHash: hash(profile),
        profile,
        profileSchemaVersion: "RuleAlignedIntrinsicProfile@3",
        grammarVersion: "rule-aligned-declarations@1",
        producerVersion: "synthetic-unit",
        auditVersion: "synthetic-unit",
        abilities: [],
        ruleProcedures: [],
      };
    });
    const request = {
        draft,
        snapshot,
        commanderPolicy: {
          version: snapshot.policyVersion,
          format: "commander",
          effectiveFrom: "2026-01-01T00:00:00Z",
          effectiveThrough: null,
          deckSize: 100,
          maximumCommanders: 2,
          bannedOracleIds: [],
        },
        evaluatedAt: snapshot.createdAt,
        extractorVersion: "1.3.0",
        intrinsicCapabilities: {
          schemaVersion: "IntrinsicCapabilitySet@1",
          label: "Agent Fixture",
          executionKind: "codex-agent-fixture",
          semanticSnapshotId: hash("synthetic-stack-semantic"),
          receiptHash: hash("synthetic-stack-receipt"),
          executionProof: false,
          productionPublished: false,
          consumer: { id: "basic-analysis", version: "2" },
          cards,
        },
        semanticDependenciesBySource: {},
        manaModel: "land-only",
        manaPolicyVersion: "mana-v2@2.3.0",
        cardScores: undefined,
      },
      services = () => ({
        clock: new FrozenClock("2026-12-08T00:00:00Z"),
        runs: new InMemoryRunStore(),
        checkpoints: new InMemoryCheckpointStore(),
      }),
      before = hash(request),
      registry = basicWorkflows.createBasicV9StackRegistry();
    const output = await executeWorkflow(
        compileWorkflow(basicWorkflows.BASIC_WORKFLOW_V9_STACK, registry),
        request,
        services(),
      ),
      handoff = basicAnalysisHandoffV9Schema.parse(output.values.basicHandoff);
    expect(handoff.roleEffectiveness.schemaVersion).toBe("RoleEvidence@3");
    expect(
      handoff.roleEffectiveness.stackInteractionModes!.some(
        (mode) => mode.oracleId === source.oracleId,
      ),
    ).toBe(true);
    expect(registry.get("B-01")!.manifest.outputSchema).toBe("BasicExtractedStageV2@5");
    expect(registry.get("B-02")!.manifest.version).toBe("2.7.0");
    const forged = structuredClone(handoff);
    forged.roleEffectiveness.stackInteractionModes![0].scopeFactor = 0;
    expect(basicAnalysisHandoffV9Schema.safeParse(forged).success).toBe(false);
    expect(hash(request)).toBe(before);
    const old = await executeWorkflow(
      compileWorkflow(
        basicWorkflows.BASIC_WORKFLOW_V9_LIBRARY,
        basicWorkflows.createBasicV9LibraryRegistry(),
      ),
      request,
      services(),
    );
    expect(
      basicAnalysisHandoffV9Schema.parse(old.values.basicHandoff).roleEffectiveness.schemaVersion,
    ).toBe("RoleEvidence@2");
  }, 60000);
  it("publishes the new role record and uses one counter contribution per bound mode", () => {
    project();
    const source = { ...input, capabilityFeatures: { roles: [] }, staticSearchPools: [] },
      before = hash(source),
      old = roles.buildRoleEvidence(source, { topLibraryAccess: true }),
      upgraded = roles.buildRoleEvidence(source, {
        topLibraryAccess: true,
        stackInteractions: true,
      });
    expect(old.schemaVersion).toBe("RoleEvidence@2");
    expect(old).not.toHaveProperty("stackInteractionModes");
    expect(upgraded.schemaVersion).toBe("RoleEvidence@3");
    expect(upgraded.policyVersion).toBe("RoleEffectivenessPolicy@2");
    expect(upgraded.stackInteractionModes).toEqual(project());
    for (const name of ["Counterspell", "Dispel", "Mindbreak Trap", "Swan Song", "Reprieve"]) {
      const selected = mode(name),
        rows = upgraded.contributions.filter(
          (row) => row.oracleId === selected.oracleId && row.channel === "counterspell",
        );
      expect(rows).toHaveLength(1);
      expect(rows[0].baseEffectiveness).toBe(selected.baseEffectiveness);
      expect(rows[0].modeId).toBe(selected.modeId);
    }
    expect(hash(source)).toBe(before);
    expect(roles.buildRoleEvidence(source, { topLibraryAccess: true })).toEqual(old);
  });
  it("uses the actual stack selector rather than the wording of the whole face", () => {
    expect(mode("Counterspell").effects[0]).toMatchObject({
      operation: "counter",
      objectKinds: ["spell"],
      zones: ["stack"],
    });
    expect(mode("Dispel").effects[0].coveredCardTypes).toEqual(["Instant"]);
    expect(mode("Fierce Guardianship").effects[0].excludedCardTypes).toContain("Creature");
    expect(mode("Mental Misstep").effects[0].restrictions).toContainEqual({
      kind: "numeric",
      field: "mana-value",
      comparison: "eq",
      value: 1,
    });
    expect(mode("Counterspell").scopeFactor).toBeGreaterThan(mode("Dispel").scopeFactor);
  });
  it("preserves stack exile, multiple chosen targets and the actual alternative cost condition", () => {
    const trap = mode("Mindbreak Trap");
    expect(trap.effects[0]).toMatchObject({
      operation: "exile",
      objectKinds: ["spell"],
      targetCount: { kind: "chosen-number", minimum: 0, maximum: null },
    });
    expect(trap.alternativePayments[0].conditions.join(" ")).toMatch(/three or more spells/i);
    expect(trap.printedMana).toBeGreaterThan(0);
    expect(trap.counterKind).toBe("stack-exile");
  });
  it("keeps life, pitch and commander conditions bound without making printed costs zero", () => {
    const force = mode("Force of Will"),
      fierce = mode("Fierce Guardianship");
    expect(force.alternativePayments[0].conditions.join(" ")).toMatch(/life.*exile.*blue/i);
    expect(
      force.alternativePayments[0].queries.some((query) =>
        JSON.stringify(query.query).includes('"zone":"hand"'),
      ),
    ).toBe(true);
    expect(fierce.alternativePayments[0].conditions.join(" ")).toMatch(/commander/i);
    expect(force.printedMana).toBeGreaterThan(fierce.printedMana!);
    expect(force.paymentEvidenceIds.length).toBeGreaterThan(0);
  });
  it("records compensation and separate benefits without giving their resource credit to the counter", () => {
    expect(
      mode("Swan Song").compensation.some((effect) => effect.operation === "create-token"),
    ).toBe(true);
    expect(mode("Reprieve").effects[0].operation).toBe("return-hand");
    expect(
      mode("Reprieve").benefits.some(
        (effect) => effect.operation === "draw" && effect.contributionOwner === "other-role",
      ),
    ).toBe(true);
    expect(mode("Subtlety").effects[0]).toMatchObject({
      operation: "put-library",
      zones: ["stack"],
      chooser: "object-owner",
    });
  });
  it("requires a legal new target for redirection and retains the activated source payment", () => {
    const skite = mode("Spellskite"),
      swat = mode("Deflecting Swat");
    expect(skite.counterKind).toBe("redirection");
    expect(skite.requiredContext).toContain("legal-new-targets");
    expect(skite.activationCosts.some((cost) => cost.kind === "hybrid-mana")).toBe(true);
    expect(swat.effects[0].objectKinds).toEqual(["ability", "spell"]);
    expect(swat.effects[0].operation).toBe("redirect");
  });
  it("rejects a detached profile and missing bound source line", () => {
    project();
    const changed = structuredClone(input),
      card = changed.intrinsicCapabilities.cards.find(
        (card) =>
          card.oracleId === input.cardFacts.find((card) => card.name === "Dispel")!.oracleId,
      )!;
    card.profileHash = hash("detached");
    expect(() => roles.projectStackInteractionModes(changed)).toThrow(/binding|profile/i);
    const missing = structuredClone(input);
    missing.cardFacts.find((card) => card.name === "Dispel")!.faces[0].abilityLines = [];
    expect(() => roles.projectStackInteractionModes(missing)).toThrow(/evidence|line/i);
  });
  it("records the actual tax and separates zero from an unresolved payment", () => {
    const two = taxed("{2}"),
      three = taxed("{3}"),
      zero = taxed("{0}"),
      variable = taxed("{X}");
    expect(two).toMatchObject({
      counterKind: "soft-tax",
      tax: { status: "known", manaExpression: "{2}", manaAmount: 2, payer: "target-controller" },
    });
    expect(three.baseEffectiveness!).toBeGreaterThan(two.baseEffectiveness!);
    expect(zero.qualityFactor).toBe(0);
    expect(variable.tax?.status).toBe("unquantified");
    expect(variable.baseEffectiveness).toBeNull();
  });
  it("does not treat choosing targets for a newly created copy as changing the original", () => {
    const rows = project(),
      ids = ["Reiterate", "Hive Mind"].map(
        (name) => input.cardFacts.find((card) => card.name === name)!.oracleId,
      );
    expect(rows.some((mode) => ids.includes(mode.oracleId))).toBe(false);
  });
  it("separates source ward and persistent casting restrictions from general responses", () => {
    for (const name of ["Hexing Squelcher", "Tivit, Seller of Secrets", "Minthara, Merciless Soul"])
      expect(mode(name).contributionOwner).toBe("source-protection-diagnostic");
    expect(mode("Vexing Bauble").contributionOwner).toBe("restriction-diagnostic");
    const upgraded = roles.buildRoleEvidence(
      { ...input, capabilityFeatures: { roles: [] }, staticSearchPools: [] },
      { topLibraryAccess: true, stackInteractions: true },
    );
    for (const name of ["Hexing Squelcher", "Vexing Bauble"]) {
      const oracle = input.cardFacts.find((card) => card.name === name)!.oracleId;
      expect(
        upgraded.contributions.some(
          (row) => row.oracleId === oracle && row.channel === "counterspell",
        ),
      ).toBe(false);
    }
  });
  it("uses the bound controller query and preserves a state-dependent tax", () => {
    expect(mode("Spell Pierce").tax).toMatchObject({
      status: "known",
      manaAmount: 2,
      payer: "target-controller",
    });
    const dynamic = mode("Spell Stutter");
    expect(dynamic.tax?.status).toBe("state-dependent");
    expect(dynamic.tax?.manaAmount).toBeNull();
    expect(dynamic.baseEffectiveness).toBeNull();
  });
  it("preserves delayed compensation and mana benefits as separate referenced effects", () => {
    expect(
      mode("Arcane Denial").compensation.some(
        (effect) => effect.resolutionTiming === "delayed" && effect.resourceKind === "draw",
      ),
    ).toBe(true);
    expect(
      mode("Arcane Denial").benefits.some(
        (effect) => effect.resolutionTiming === "delayed" && effect.resourceKind === "draw",
      ),
    ).toBe(true);
    expect(
      mode("Mana Drain").benefits.some(
        (effect) => effect.operation === "add-mana" && effect.contributionOwner === "other-role",
      ),
    ).toBe(true);
  });
  it("retains resolution eligibility and a replacement destination on a real counter", () => {
    expect(mode("Pyroblast").scopeFactor).toBeLessThan(mode("Counterspell").scopeFactor);
    expect(mode("Pyroblast").requiredContext).toContain("effect-eligibility-condition");
    const remand = mode("Remand");
    expect(remand.effects[0].operation).toBe("counter");
    expect(remand.resolutionReplacements.some((effect) => effect.destination === "hand")).toBe(
      true,
    );
    expect(remand.qualityFactor!).toBeLessThan(mode("Counterspell").qualityFactor!);
  });
});
