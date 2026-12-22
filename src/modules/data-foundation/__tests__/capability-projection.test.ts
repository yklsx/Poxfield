import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  intrinsicFactsSchema,
  projectIntrinsicFacts,
} from "@/lib/analysis-v2/intrinsic-semantics/contracts";
import { createSemanticArtifactHash as hash } from "@/lib/workflow/semantic-cache";
import type { PreparedSemanticRepository } from "../semantics/prepared-snapshot-v2";
import {
  projectCardCapabilities,
  projectFaceActions,
  projectModalModes,
  projectQuotedManaGrant,
} from "../semantics/capability-projection";

type Card = ReturnType<PreparedSemanticRepository["readForConsumer"]>["cards"][number];
const withFrozenCases = process.env.POX_FROZEN_CAPABILITY_TESTS === "1";

function derivedFaces() {
  const face = {
    typeLine: "Instant",
    oracleText: null,
    colors: [],
    power: null,
    toughness: null,
    loyalty: null,
    abilityLines: [],
  };
  return intrinsicFactsSchema.parse({
    schemaVersion: "IntrinsicCardFacts@1",
    oracleId: "derived-mutation",
    name: "Derived fixture",
    layout: "modal_dfc",
    manaValue: 3,
    colorIdentity: ["U", "G"],
    producedMana: [],
    keywords: [],
    faces: [
      { ...face, faceIndex: 0, name: "Front", manaCost: "{1}{U}{U}" },
      { ...face, faceIndex: 1, name: "Back", manaCost: "", typeLine: "Land" },
    ],
  });
}

function frozen(caseName: "enduring" | "keene", name: string) {
  const location =
    caseName === "enduring"
      ? "anikthea-target-timing-20261104/basic-evidence.json"
      : "nine-fingers-keene-20261105/basic-evidence-20261107-v2.json";
  const { handoff } = JSON.parse(readFileSync(`.runtime/analysis-v2/${location}`, "utf8"));
  const facts = projectIntrinsicFacts(
    handoff.cardFacts.find((fact: { name: string }) => fact.name === name),
  );
  const card: Card = handoff.intrinsicCapabilities.cards.find(
    (entry: Card) => entry.oracleId === facts.oracleId,
  );
  return { facts, card };
}

describe("face actions", () => {
  const sink = () => frozen("keene", "Sink into Stupor // Soporific Springs");

  it("keeps land play, spell casting, and non-stack characteristics separate", () => {
    expect(projectFaceActions(derivedFaces())).toMatchObject({
      status: "supported",
      nonBattlefieldNonStackFace: 0,
      directEntry: "stays-in-origin",
      faces: [
        { faceIndex: 0, actions: [{ kind: "cast", permission: "normal", manaCost: "{1}{U}{U}" }] },
        { faceIndex: 1, actions: [{ kind: "play-land", permission: "normal" }] },
      ],
    });
  });

  it.runIf(withFrozenCases)(
    "keeps the selected ability face and its original function scope together",
    () => {
      const projection = projectCardCapabilities(sink());
      expect(
        projection.abilities.map(({ faceIndex, functionScope }) => [faceIndex, functionScope]),
      ).toEqual([
        [0, { kind: "zones", zones: ["stack"] }],
        [1, { kind: "rule-defined", ruleNumber: "113.6h" }],
        [1, { kind: "zones", zones: ["battlefield"] }],
      ]);
    },
  );

  it("represents two castable modal faces with their distinct costs", () => {
    const facts = derivedFaces();
    facts.faces[1] = { ...facts.faces[1], typeLine: "Sorcery", manaCost: "{2}{G}" };
    expect(projectFaceActions(facts)).toMatchObject({
      faces: [
        { faceIndex: 0, actions: [{ kind: "cast", permission: "normal", manaCost: "{1}{U}{U}" }] },
        { faceIndex: 1, actions: [{ kind: "cast", permission: "normal", manaCost: "{2}{G}" }] },
      ],
    });
  });

  it("requires express permission to cast a nonmodal back and retains the front-face mana value", () => {
    const facts = derivedFaces();
    facts.layout = "transform";
    facts.faces[0] = { ...facts.faces[0], typeLine: "Creature — Human" };
    facts.faces[1] = { ...facts.faces[1], typeLine: "Creature — Insect", manaCost: "" };
    expect(projectFaceActions(facts)).toMatchObject({
      status: "supported",
      directEntry: "front-face",
      faces: [
        { faceIndex: 0 },
        {
          faceIndex: 1,
          actions: [
            { kind: "cast", permission: "express-transformed-or-converted", manaValueFromFace: 0 },
            { kind: "transform-or-convert", permission: "express-rule-or-effect" },
          ],
        },
      ],
    });
  });
});

describe("bounded source expressions", () => {
  it("keeps a quoted activated mana ability on its recipient with its own cost and scope", () => {
    const source = 'Creatures you control have "{T}: Add one mana of any color."';
    expect(projectQuotedManaGrant(source, source, "q0")).toMatchObject({
      kind: "grant-ability",
      recipient: { kind: "query", queryKey: "q0" },
      duration: "while-source-battlefield",
      granted: {
        kind: "activated",
        functionScope: { kind: "zones", zones: ["battlefield"] },
        costs: [{ kind: "tap-source", source: "granted-object" }],
        resolution: "mana-ability",
        creatureTapRestriction: true,
      },
    });
    expect(projectQuotedManaGrant(source, source.replace("any color", "green"), "q0")).toBeNull();
  });

  it("preserves mode-specific additional mana and targets", () => {
    expect(
      projectModalModes([
        { id: "first", sourceLine: "• + {1}{G} — First effect.", clauses: ["c1"], targets: ["q0"] },
        {
          id: "second",
          sourceLine: "• + {2} — Second effect.",
          clauses: ["c2", "c3"],
          targets: [],
        },
      ]),
    ).toEqual([
      {
        id: "first",
        clauses: ["c1"],
        targets: ["q0"],
        additionalCosts: [{ kind: "mana", symbols: ["{1}", "{G}"] }],
      },
      {
        id: "second",
        clauses: ["c2", "c3"],
        targets: [],
        additionalCosts: [{ kind: "mana", symbols: ["{2}"] }],
      },
    ]);
    expect(() =>
      projectModalModes([
        {
          id: "third",
          sourceLine: "• + Discard a card — Third effect.",
          clauses: ["c4"],
          targets: [],
        },
      ]),
    ).toThrow(/additional cost/i);
    expect(() =>
      projectModalModes([
        { id: "fourth", sourceLine: "• + {T} — Fourth effect.", clauses: ["c4"], targets: [] },
      ]),
    ).toThrow(/additional cost/i);
  });
});

describe.runIf(withFrozenCases)("source-bound capability projections", () => {
  it("reads historical instruction records with their original scope", () => {
    const projected = projectCardCapabilities(frozen("enduring", "Kodama's Reach"));
    expect(projected.profileSchemaVersion).toBe("RuleAlignedIntrinsicProfile@2");
    expect(projected.abilities).toMatchObject([
      { kind: "spell", functionScope: { kind: "zones", zones: ["stack"] } },
    ]);
  });

  it("distinguishes a field-wide entry replacement from an object's own entry choice", () => {
    const spelunking = projectCardCapabilities(frozen("keene", "Spelunking"));
    const gond = projectCardCapabilities(frozen("keene", "Gond Gate"));
    const springs = projectCardCapabilities(
      frozen("keene", "Sink into Stupor // Soporific Springs"),
    );
    expect(spelunking.expressions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "entry-replacement",
          sourceWindow: "already-on-battlefield",
          incoming: "any",
          result: "untapped",
          selector: { kind: "land", controller: "source-controller" },
          competingReplacements: "affected-controller-chooses",
        }),
      ]),
    );
    expect(gond.expressions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "entry-replacement",
          sourceWindow: "already-on-battlefield",
          incoming: "any",
          selector: { kind: "gate", controller: "source-controller" },
        }),
      ]),
    );
    expect(springs.expressions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "entry-replacement",
          sourceWindow: "as-source-enters",
          selector: { kind: "source-object" },
          choice: {
            kind: "may-pay-life",
            amount: 3,
            chooser: "entering-object-controller",
            timing: "before-entry",
          },
          result: "tapped-if-declined",
          evidence: expect.objectContaining({
            faceIndex: 1,
            locator: "/abilities/1/instructions/0",
          }),
        }),
      ]),
    );
  });

  it("binds the vigilance grant to the counter mode, with a single mode chosen on the stack", () => {
    const projected = projectCardCapabilities(frozen("enduring", "Felidar Retreat"));
    expect(projected.expressions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "modal",
          choose: { minimum: 1, maximum: 1, repeat: false, timing: "put-trigger-on-stack" },
          modes: [
            { id: "tokens", clauses: ["c1"], targets: [], additionalCosts: [] },
            { id: "counters", clauses: ["c2", "c3"], targets: [], additionalCosts: [] },
          ],
        }),
        expect.objectContaining({
          kind: "grant-ability",
          recipient: { kind: "objects-affected-by-clause", clauseKey: "c2", queryKey: "q2" },
          duration: "end-of-turn",
          granted: { kind: "keyword", keyword: "vigilance" },
        }),
      ]),
    );
  });

  it("preserves a life alternative, the eligible spell, and its per-turn window", () => {
    const projected = projectCardCapabilities(frozen("enduring", "Demon of Fate's Design"));
    expect(projected.expressions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "alternative-cast-cost",
          spellQueryKey: "q0",
          window: "your-turn",
          maximumPerTurn: 1,
          limitScope: "source-object",
          cost: { kind: "life", amount: "spell-mana-value" },
        }),
      ]),
    );
  });

  it("keeps intrinsic menace, a dynamic grant, and optional copy timing independent", () => {
    const projected = projectCardCapabilities(frozen("enduring", "Anikthea, Hand of Erebos"));
    expect(projected.expressions).toHaveLength(2);
    expect(projected.expressions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "grant-ability",
          recipient: { kind: "query", queryKey: "q0" },
          duration: "while-source-battlefield",
          granted: { kind: "keyword", keyword: "menace" },
        }),
        expect.objectContaining({
          kind: "linked-exile-copy",
          target: { queryKey: "q1", minimum: 0, maximum: 1, timing: "put-trigger-on-stack" },
          resolution: {
            requireLegalTarget: true,
            order: ["exile-target", "copy-exiled-card"],
            noTarget: "no-copy",
          },
        }),
      ]),
    );
  });

  it("binds the cast-history requirement only to the intervening-if destruction ability", () => {
    const projected = projectCardCapabilities(frozen("enduring", "Cacophony Unleashed"));
    expect(projected.expressions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "cast-history-condition",
          object: "entering-source",
          caster: "ability-controller",
          checks: ["trigger", "resolution"],
          evidence: expect.objectContaining({
            abilityKey: "a0",
            locator: "/abilities/0/conditions/0",
          }),
        }),
      ]),
    );
    expect(
      projected.expressions.filter(({ kind }) => kind === "cast-history-condition"),
    ).toHaveLength(1);
  });

  it("rejects a changed source fact or resealed ability reference", () => {
    const fixture = frozen("enduring", "Felidar Retreat");
    expect(() =>
      projectCardCapabilities({ ...fixture, facts: { ...fixture.facts, layout: "transform" } }),
    ).toThrow(/facts/i);
    const badReference = { ...fixture.card.abilities[0], pointer: "/abilities/9" };
    expect(() =>
      projectCardCapabilities({ ...fixture, card: { ...fixture.card, abilities: [badReference] } }),
    ).toThrow(/reference/i);
  });

  it("leaves unrecognized profile versions or statements explicitly unprojected", () => {
    const fixture = frozen("keene", "Spelunking");
    const abilities = z
      .array(
        z.looseObject({
          instructions: z.array(z.looseObject({ statement: z.string() })),
        }),
      )
      .parse(fixture.card.profile.abilities);
    abilities[1].instructions[0].statement = "Unrecognized replacement statement.";
    const profile = { ...fixture.card.profile, abilities };
    const profileHash = hash(profile);
    const card = {
      ...fixture.card,
      profile,
      profileHash,
      abilities: fixture.card.abilities.map(({ key, pointer }) => ({
        key,
        pointer,
        definitionId: `intrinsic:${hash({ semanticKey: fixture.card.semanticKey, profileHash, key, pointer })}`,
      })),
    };
    expect(projectCardCapabilities({ ...fixture, card }).coverage).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "replacement-effect", status: "unprojected" }),
      ]),
    );
  });
});
