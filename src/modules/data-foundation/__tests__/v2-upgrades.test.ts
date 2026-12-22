import { describe, expect, it } from "vitest";
import { createSemanticArtifactHash as hash } from "@/lib/workflow/semantic-cache";
import type { CardFactProfile, ResolvedDeckSnapshot } from "@/lib/workflow/contracts";
import { classifyAbilityLineV2, extractCardFactsV2 } from "../card-facts-v2";
import { matchesSelectorOnCard } from "../semantics/selector-evaluator";
import {
  projectCardCapabilitiesV2,
  projectFaceActionsV2,
} from "../semantics/capability-projection-v2";

function makeSnapshot(cards: ResolvedDeckSnapshot["mainboard"]): ResolvedDeckSnapshot {
  return {
    snapshotId: "snapshot:" + "a".repeat(64),
    contentHash: "a".repeat(64),
    name: "Test Deck",
    commanders: [
      {
        oracleId: "00000000-0000-4000-8000-000000000001",
        name: "Test Commander",
        quantity: 1,
        zone: "command",
        manaValue: 3,
        manaCost: "{2}{G}",
        colors: ["G"],
        colorIdentity: ["G", "W"],
        producedMana: [],
        typeLine: "Legendary Creature — Elf",
        oracleText: null,
        keywords: [],
        layout: "normal",
        power: "3",
        toughness: "3",
        loyalty: null,
        legalities: { commander: "legal" },
        faceData: [
          {
            name: "Test Commander",
            manaCost: "{2}{G}",
            typeLine: "Legendary Creature — Elf",
            oracleText: null,
            colors: ["G"],
            power: "3",
            toughness: "3",
            loyalty: null,
          },
        ],
      },
    ],
    mainboard: cards,
    source: { kind: "text" },
    cardDataVersion: "2026-11-22",
    policyVersion: "commander-v1",
    dataVersions: { cardData: "2026-11-22", commanderPolicy: "commander-v1" },
    createdAt: "2026-11-24T00:00:00Z",
  };
}

describe("Data Foundation V2 upgrades", () => {
  it("D-10@1.2.0 avoids false-positive activated classification for quotes, reminders, modal bullets, and As-enters", () => {
    expect(classifyAbilityLineV2('Creatures you control have "{T}: Add {G}."', "Enchantment")).toBe(
      "static",
    );
    expect(
      classifyAbilityLineV2(
        "As this land enters, you may pay 2 life. (Reminder: something.)",
        "Land",
      ),
    ).toBe("static");
    expect(classifyAbilityLineV2("• Destroy target artifact.", "Sorcery")).toBe("spell");
    expect(classifyAbilityLineV2("[+1]: Draw a card.", "Planeswalker")).toBe("activated");
    expect(classifyAbilityLineV2("{2}, {T}: Draw a card.", "Artifact")).toBe("activated");

    const snap = makeSnapshot([
      {
        oracleId: "00000000-0000-4000-8000-000000000002",
        name: "Cryptolith Test",
        quantity: 1,
        zone: "main",
        manaValue: 2,
        manaCost: "{1}{G}",
        colors: ["G"],
        colorIdentity: ["G"],
        producedMana: [],
        typeLine: "Enchantment",
        oracleText: 'Creatures you control have "{T}: Add one mana of any color."',
        keywords: [],
        layout: "normal",
        power: null,
        toughness: null,
        loyalty: null,
        legalities: { commander: "legal" },
        faceData: [
          {
            name: "Cryptolith Test",
            manaCost: "{1}{G}",
            typeLine: "Enchantment",
            oracleText: 'Creatures you control have "{T}: Add one mana of any color."',
            colors: ["G"],
            power: null,
            toughness: null,
            loyalty: null,
          },
        ],
      },
    ]);

    const facts = extractCardFactsV2(snap, "1.2.0");
    const enchant = facts.find((f) => f.name === "Cryptolith Test")!;
    expect(enchant.faces[0].abilityLines[0].kind).toBe("static");
  });

  it("D-10@1.3.0 accurately classifies free-cast effects, loyalty, Saga chapters, Ward, modal bullets, cycling/Encore/Warp, delayed triggers, additional costs, and Time Lord subtypes", () => {
    // 1. Free-cast effects inside activated / triggered / spell / static lines must NOT be labeled alternative-cost
    expect(
      classifyAbilityLineV2(
        "−8: For each player, search that player's library for a nonland card and exile it, then that player shuffles. You may cast those cards without paying their mana costs.",
        "Legendary Planeswalker — Jace",
      ),
    ).toBe("activated");
    expect(
      classifyAbilityLineV2(
        "Whenever Narset attacks, exile the top four cards of your library. Until end of turn, you may cast noncreature spells from among those cards without paying their mana costs.",
        "Legendary Creature — Human Monk",
      ),
    ).toBe("triggered");
    expect(
      classifyAbilityLineV2(
        "For each player, choose target nonenchantment, nonland permanent that player controls. They may cast it without paying its mana cost.",
        "Instant",
      ),
    ).toBe("spell");
    expect(
      classifyAbilityLineV2(
        "{T}, Sacrifice this creature: Choose an exiled card an opponent owns with a void counter on it. You may play it this turn without paying its mana cost.",
        "Creature — Dauthi Rogue",
      ),
    ).toBe("activated");
    expect(
      classifyAbilityLineV2(
        "Search your library for a card, exile it face down, then shuffle. If this spell was bargained, you may cast the exiled card without paying its mana cost if its mana value is 4 or less.",
        "Sorcery",
      ),
    ).toBe("spell");
    expect(
      classifyAbilityLineV2(
        "Once during each of your turns, you may cast an enchantment spell by paying life equal to its mana value rather than paying its mana cost.",
        "Enchantment Creature — Demon",
      ),
    ).toBe("static");

    // 2. True self alternative-cost lines & keywords (including Warp)
    expect(
      classifyAbilityLineV2(
        "If you control a commander, you may cast this spell without paying its mana cost.",
        "Instant",
      ),
    ).toBe("alternative-cost");
    expect(
      classifyAbilityLineV2(
        "You may pay 1 life and exile a blue card from your hand rather than pay this spell's mana cost.",
        "Instant",
      ),
    ).toBe("alternative-cost");
    expect(
      classifyAbilityLineV2(
        "Warp {1}{U} (You may cast this card from your hand for its warp cost.)",
        "Creature — Human Bard",
      ),
    ).toBe("alternative-cost");

    // 3. Expanded activated keywords (Basic landcycling, Encore)
    expect(
      classifyAbilityLineV2(
        "Basic landcycling {1} ({1}, Discard this card: Search your library for a basic land card, reveal it, put it into your hand, then shuffle.)",
        "Land",
      ),
    ).toBe("activated");
    expect(
      classifyAbilityLineV2(
        "Encore {6}{W}{W} ({6}{W}{W}, Exile this card from your graveyard: For each opponent, create a token copy.)",
        "Creature — Angel",
      ),
    ).toBe("activated");

    // 4. Saga chapters & standalone Ward -> triggered
    expect(
      classifyAbilityLineV2(
        "I, II — Mill two cards, then you may return a creature card from your graveyard to your hand.",
        "Enchantment — Saga",
      ),
    ).toBe("triggered");
    expect(
      classifyAbilityLineV2(
        "III — Create Avacyn, a legendary 8/8 white Angel creature token.",
        "Enchantment — Saga",
      ),
    ).toBe("triggered");
    expect(classifyAbilityLineV2("Ward—Pay 9 life.", "Legendary Creature — Human Rogue")).toBe(
      "triggered",
    );
    expect(
      classifyAbilityLineV2(
        "Ward—Waterbend {4}. (Whenever this creature becomes the target...)",
        "Legendary Creature — Serpent",
      ),
    ).toBe("triggered");

    // 5. Instant/Sorcery delayed triggers -> spell; direct cast trigger -> triggered
    expect(
      classifyAbilityLineV2(
        "At the beginning of your next upkeep, pay {3}{U}{U}. If you don't, you lose the game.",
        "Instant",
      ),
    ).toBe("spell");
    expect(
      classifyAbilityLineV2(
        "When you next cast an instant spell, cast a sorcery spell, or activate a loyalty ability this turn, copy that spell or ability twice.",
        "Instant",
      ),
    ).toBe("spell");
    expect(classifyAbilityLineV2("When you cast this spell, draw a card.", "Sorcery")).toBe(
      "triggered",
    );

    // 6. Additional costs unified as static
    expect(
      classifyAbilityLineV2(
        "As an additional cost to cast this spell, sacrifice a creature.",
        "Sorcery",
      ),
    ).toBe("static");
    expect(
      classifyAbilityLineV2(
        "Kicker {1}{B} (You may pay an additional {1}{B} as you cast this spell.)",
        "Instant",
      ),
    ).toBe("static");
    expect(
      classifyAbilityLineV2(
        "Bargain (You may sacrifice an artifact, enchantment, or token as you cast this spell.)",
        "Sorcery",
      ),
    ).toBe("static");
    expect(classifyAbilityLineV2("Spree (Choose one or more additional costs.)", "Sorcery")).toBe(
      "static",
    );

    // 7. Modal bullet inheritance & Time Lord multi-word subtype via extractCardFactsV2
    const snap = makeSnapshot([
      {
        oracleId: "00000000-0000-4000-8000-000000000010",
        name: "Felidar Retreat",
        quantity: 1,
        zone: "main",
        manaValue: 4,
        manaCost: "{3}{W}",
        colors: ["W"],
        colorIdentity: ["W"],
        producedMana: [],
        typeLine: "Enchantment",
        oracleText:
          "Landfall — Whenever a land you control enters, choose one —\n• Create a 2/2 white Cat Beast creature token.\n• Put a +1/+1 counter on each creature you control.",
        keywords: ["Landfall"],
        layout: "normal",
        power: null,
        toughness: null,
        loyalty: null,
        legalities: { commander: "legal" },
        faceData: [
          {
            name: "Felidar Retreat",
            manaCost: "{3}{W}",
            typeLine: "Enchantment",
            oracleText:
              "Landfall — Whenever a land you control enters, choose one —\n• Create a 2/2 white Cat Beast creature token.\n• Put a +1/+1 counter on each creature you control.",
            colors: ["W"],
            power: null,
            toughness: null,
            loyalty: null,
          },
        ],
      },
      {
        oracleId: "00000000-0000-4000-8000-000000000011",
        name: "The Tenth Doctor",
        quantity: 1,
        zone: "main",
        manaValue: 5,
        manaCost: "{3}{U}{R}",
        colors: ["U", "R"],
        colorIdentity: ["U", "R"],
        producedMana: [],
        typeLine: "Legendary Creature — Time Lord Doctor",
        oracleText: "Allons-y! — Whenever you attack, exile cards from the top of your library.",
        keywords: [],
        layout: "normal",
        power: "3",
        toughness: "5",
        loyalty: null,
        legalities: { commander: "legal" },
        faceData: [
          {
            name: "The Tenth Doctor",
            manaCost: "{3}{U}{R}",
            typeLine: "Legendary Creature — Time Lord Doctor",
            oracleText:
              "Allons-y! — Whenever you attack, exile cards from the top of your library.",
            colors: ["U", "R"],
            power: "3",
            toughness: "5",
            loyalty: null,
          },
        ],
      },
    ]);

    const facts = extractCardFactsV2(snap, "1.3.0");
    const felidar = facts.find((f) => f.name === "Felidar Retreat")!;
    expect(felidar.faces[0].abilityLines.map((l) => l.kind)).toEqual([
      "triggered",
      "triggered",
      "triggered",
    ]);

    const doctor = facts.find((f) => f.name === "The Tenth Doctor")!;
    expect(doctor.faces[0].subtypes).toEqual(["Time Lord", "Doctor"]);
  });

  it("selector-evaluator supports numeric, is-not, color, and zone-aware MDFC/adventure faces", () => {
    const mdfcCard: Pick<CardFactProfile, "oracleId" | "layout" | "manaValue" | "faces"> = {
      oracleId: "mdfc-1",
      layout: "modal_dfc",
      manaValue: 3,
      faces: [
        {
          name: "Sink",
          manaCost: "{1}{U}{U}",
          typeLine: "Instant",
          oracleText: null,
          colors: ["U"],
          power: null,
          toughness: null,
          loyalty: null,
          faceIndex: 0,
          supertypes: [],
          cardTypes: ["Instant"],
          subtypes: [],
          manaSymbols: ["{1}", "{U}", "{U}"],
          hasVariableMana: false,
          hasPhyrexianMana: false,
          abilityLines: [],
        },
        {
          name: "Soporific Springs",
          manaCost: null,
          typeLine: "Land",
          oracleText: null,
          colors: [],
          power: null,
          toughness: null,
          loyalty: null,
          faceIndex: 1,
          supertypes: [],
          cardTypes: ["Land"],
          subtypes: [],
          manaSymbols: [],
          hasVariableMana: false,
          hasPhyrexianMana: false,
          abilityLines: [],
        },
      ],
    };

    expect(
      matchesSelectorOnCard(
        { anyOf: [{ allOf: [{ kind: "card-type", operator: "is", value: "Land" }] }] },
        mdfcCard,
        { zone: "hand" },
      ),
    ).toBe(true);

    // CR 712.8a: in library/graveyard/exile/command, a modal DFC has ONLY its front face characteristics.
    expect(
      matchesSelectorOnCard(
        { anyOf: [{ allOf: [{ kind: "card-type", operator: "is", value: "Land" }] }] },
        mdfcCard,
        { zone: "library" },
      ),
    ).toBe(false);
    expect(
      matchesSelectorOnCard(
        { anyOf: [{ allOf: [{ kind: "card-type", operator: "is", value: "Land" }] }] },
        mdfcCard,
        { zone: "graveyard" },
      ),
    ).toBe(false);

    expect(
      matchesSelectorOnCard(
        {
          anyOf: [
            {
              allOf: [
                { kind: "numeric", field: "mana-value", comparison: "lte", value: 3 },
                { kind: "card-type", operator: "is-not", value: "Creature" },
              ],
            },
          ],
        },
        mdfcCard,
        { zone: "library" },
      ),
    ).toBe(true);
  });

  it("PreparedCapabilityProjection@2 supports split/adventure layouts and compiles AST without hash whitelist", () => {
    const facts = {
      schemaVersion: "IntrinsicCardFacts@1" as const,
      oracleId: "00000000-0000-4000-8000-000000000099",
      name: "Doubling Test // Token Adventure",
      layout: "adventure",
      manaValue: 4,
      colorIdentity: ["G"],
      producedMana: [],
      keywords: [],
      faces: [
        {
          faceIndex: 0,
          name: "Doubling Test",
          manaCost: "{3}{G}",
          typeLine: "Enchantment",
          oracleText:
            "If one or more tokens would be created under your control, twice that many of those tokens are created instead.",
          colors: ["G"],
          power: null,
          toughness: null,
          loyalty: null,
          abilityLines: [
            {
              lineIndex: 0,
              kind: "static" as const,
              locator: "face[0].oracleText#line:1",
              text: "If one or more tokens would be created under your control, twice that many of those tokens are created instead.",
            },
          ],
        },
        {
          faceIndex: 1,
          name: "Token Adventure",
          manaCost: "{1}{G}",
          typeLine: "Sorcery — Adventure",
          oracleText: "Create a 1/1 green Saproling creature token.",
          colors: ["G"],
          power: null,
          toughness: null,
          loyalty: null,
          abilityLines: [
            {
              lineIndex: 0,
              kind: "spell" as const,
              locator: "face[1].oracleText#line:1",
              text: "Create a 1/1 green Saproling creature token.",
            },
          ],
        },
      ],
    };

    const actions = projectFaceActionsV2(facts);
    expect(actions.status).toBe("supported");
    if (actions.status === "supported") {
      expect(actions.faces[1].actions[0].kind).toBe("adventure-cast");
    }

    const profile = {
      schemaVersion: "RuleAlignedIntrinsicProfile@3" as const,
      oracleId: facts.oracleId,
      abilities: [
        {
          abilityKey: "a0",
          kind: "static" as const,
          origin: { faceIndex: 0, lineIndexes: [0] },
          functionScope: { kind: "zones" as const, zones: ["battlefield" as const] },
          ruleNumbers: ["614.1a"],
          queries: [],
          quantities: [],
          conditions: [],
          instructions: [
            {
              clauseKey: "c0",
              operation: "replacement-effect" as const,
              statement:
                "If one or more tokens would be created under your control, twice that many of those tokens are created instead.",
              queryKeys: [],
              quantityKeys: [],
              duration: "while-source-battlefield" as const,
            },
          ],
        },
      ],
      ruleProcedures: [],
      unmodeledLines: [],
    };

    const profileHash = hash(profile);
    const semanticKey = hash({ oracleId: facts.oracleId });
    const definitionId = `intrinsic:${hash({ semanticKey, profileHash, key: "a0", pointer: "/abilities/0" })}`;

    const projected = projectCardCapabilitiesV2({
      facts,
      card: {
        oracleId: facts.oracleId,
        sourceId: "test",
        factsHash: hash(facts),
        semanticKey,
        profileHash,
        profile,
        profileSchemaVersion: "RuleAlignedIntrinsicProfile@3",
        grammarVersion: "rule-aligned-declarations@1",
        producerVersion: "S-20@10.5.0",
        auditVersion: "A-30@7.5.0",
        abilities: [{ definitionId, key: "a0", pointer: "/abilities/0" }],
        ruleProcedures: [],
      },
    });

    expect(projected.projectionVersion).toBe("PreparedCapabilityProjection@2");
    expect(
      projected.expressions.some(
        (e) => e.kind === "multiplier-replacement" && e.target === "tokens",
      ),
    ).toBe(true);
    expect(projected.coverage.every((c) => c.status === "projected")).toBe(true);
  });

  it("PreparedCapabilityProjection@2 compiles cost-reduction, multi-clause modal targets, and preserves D-10@1.2.0 compat", () => {
    const baseFacts = extractCardFactsV2(
      makeSnapshot([
        {
          oracleId: "00000000-0000-4000-8000-000000000033",
          name: "Reducer And Modal",
          quantity: 1,
          zone: "main",
          manaValue: 3,
          manaCost: "{2}{W}",
          colors: ["W"],
          colorIdentity: ["W"],
          producedMana: [],
          typeLine: "Enchantment",
          oracleText:
            "Enchantment spells you cast cost {1} less to cast.\nChoose one —\n• Destroy target artifact.\n• Draw a card, then discard a card.",
          keywords: [],
          layout: "normal",
          power: null,
          toughness: null,
          loyalty: null,
          legalities: { commander: "legal" },
          faceData: [
            {
              name: "Reducer And Modal",
              manaCost: "{2}{W}",
              typeLine: "Enchantment",
              oracleText:
                "Enchantment spells you cast cost {1} less to cast.\nChoose one —\n• Destroy target artifact.\n• Draw a card, then discard a card.",
              colors: ["W"],
              power: null,
              toughness: null,
              loyalty: null,
            },
          ],
        },
      ]),
      "1.2.0",
    );
    const fact = baseFacts.find((f) => f.name === "Reducer And Modal")!;
    const intrinsic = {
      schemaVersion: "IntrinsicCardFacts@1" as const,
      oracleId: fact.oracleId,
      name: fact.name,
      layout: fact.layout,
      manaValue: fact.manaValue,
      colorIdentity: fact.colorIdentity,
      producedMana: fact.producedMana,
      keywords: fact.keywords,
      faces: fact.faces.map((face) => ({
        faceIndex: face.faceIndex,
        name: face.name,
        manaCost: face.manaCost,
        typeLine: face.typeLine,
        oracleText: face.oracleText,
        colors: face.colors,
        power: face.power,
        toughness: face.toughness,
        loyalty: face.loyalty,
        abilityLines: face.abilityLines.map((l) => ({
          lineIndex: l.lineIndex,
          text: l.text,
          kind: l.kind,
          locator: l.evidence.locator,
        })),
      })),
    };
    // Simulate a card profile originally hashed under V1 D-10@1.1.0 (which treated bullet lines with ':'? No, non-matching kind in line 2)
    const v1HashFacts = {
      ...intrinsic,
      faces: intrinsic.faces.map((f) => ({
        ...f,
        abilityLines: f.abilityLines.map((l) => ({
          ...l,
          kind: /^•/.test(l.text) ? ("static" as const) : l.kind,
        })),
      })),
    };

    const profile = {
      schemaVersion: "RuleAlignedIntrinsicProfile@3" as const,
      oracleId: fact.oracleId,
      abilities: [
        {
          abilityKey: "a0",
          kind: "static" as const,
          origin: { faceIndex: 0, lineIndexes: [0] },
          functionScope: { kind: "zones" as const, zones: ["battlefield" as const] },
          ruleNumbers: ["601.2f"],
          queries: [
            {
              queryKey: "q0",
              kind: "objects",
              selection: "all",
              perspective: "you",
              relation: "owned-by",
              objects: {
                anyOf: [{ allOf: [{ kind: "card-type", operator: "is", value: "Enchantment" }] }],
              },
            },
          ],
          quantities: [],
          conditions: [],
          instructions: [
            {
              clauseKey: "c0",
              operation: "cost-reduction" as const,
              statement: "Enchantment spells you cast cost {1} less to cast.",
              queryKeys: ["q0"],
              quantityKeys: [],
              duration: "while-source-battlefield" as const,
            },
          ],
        },
        {
          abilityKey: "a1",
          kind: "triggered" as const,
          origin: { faceIndex: 0, lineIndexes: [1, 2, 3] },
          functionScope: { kind: "zones" as const, zones: ["battlefield" as const] },
          ruleNumbers: ["700.2"],
          queries: [
            {
              queryKey: "q1",
              kind: "objects",
              selection: "target",
              perspective: "any",
              relation: "any",
              objects: {
                anyOf: [{ allOf: [{ kind: "card-type", operator: "is", value: "Artifact" }] }],
              },
            },
          ],
          quantities: [],
          conditions: [],
          instructions: [
            {
              clauseKey: "c0",
              operation: "choice" as const,
              statement: "Choose one —",
              queryKeys: [],
              quantityKeys: [],
              duration: "one-shot" as const,
            },
            {
              clauseKey: "c1",
              operation: "destroy" as const,
              statement: "Destroy target artifact.",
              queryKeys: ["q1"],
              quantityKeys: [],
              duration: "one-shot" as const,
            },
            {
              clauseKey: "c2",
              operation: "draw" as const,
              statement: "Draw a card",
              queryKeys: [],
              quantityKeys: [],
              duration: "one-shot" as const,
            },
            {
              clauseKey: "c3",
              operation: "discard" as const,
              statement: "discard a card.",
              queryKeys: [],
              quantityKeys: [],
              duration: "one-shot" as const,
            },
          ],
        },
      ],
      ruleProcedures: [],
      unmodeledLines: [],
    };
    const profileHash = hash(profile);
    const semanticKey = hash({ oracleId: fact.oracleId });
    const projected = projectCardCapabilitiesV2({
      facts: intrinsic,
      card: {
        oracleId: fact.oracleId,
        sourceId: "test",
        factsHash: hash(v1HashFacts),
        semanticKey,
        profileHash,
        profile,
        profileSchemaVersion: "RuleAlignedIntrinsicProfile@3",
        grammarVersion: "rule-aligned-declarations@1",
        producerVersion: "S-20@10.5.0",
        auditVersion: "A-30@7.5.0",
        abilities: profile.abilities.map((a, idx) => ({
          definitionId: `intrinsic:${hash({ semanticKey, profileHash, key: a.abilityKey, pointer: `/abilities/${idx}` })}`,
          key: a.abilityKey,
          pointer: `/abilities/${idx}`,
        })),
        ruleProcedures: [],
      },
    });

    const redExpr = projected.expressions.find((e) => e.kind === "cost-reduction") as
      { genericAmount?: number; spellQueryKey?: string } | undefined;
    expect(redExpr?.genericAmount).toBe(1);
    expect(redExpr?.spellQueryKey).toBe("q0");

    const modalExpr = projected.expressions.find((e) => e.kind === "modal") as
      | {
          modes: Array<{ clauses: string[]; targets: string[] }>;
        }
      | undefined;
    expect(modalExpr?.modes[0].clauses).toEqual(["c1"]);
    expect(modalExpr?.modes[0].targets).toEqual(["q1"]);
    expect(modalExpr?.modes[1].clauses).toEqual(["c2", "c3"]);
  });

  it("selector-evaluator evaluates keyword predicates and per-face stack mana value; projection handles enter-tapped & grant-land-types", () => {
    const adventureCard: Pick<CardFactProfile, "oracleId" | "layout" | "manaValue" | "faces"> & {
      keywords: string[];
    } = {
      oracleId: "adv-1",
      layout: "adventure",
      manaValue: 5,
      keywords: ["Flying"],
      faces: [
        {
          faceIndex: 0,
          name: "Big Dragon",
          manaCost: "{3}{R}{R}",
          typeLine: "Creature — Dragon",
          oracleText: "Flying",
          colors: ["R"],
          power: "5",
          toughness: "5",
          loyalty: null,
          supertypes: [],
          cardTypes: ["Creature"],
          subtypes: ["Dragon"],
          manaSymbols: ["{3}", "{R}", "{R}"],
          hasVariableMana: false,
          hasPhyrexianMana: false,
          abilityLines: [],
        },
        {
          faceIndex: 1,
          name: "Quick Burn",
          manaCost: "{1}{R}",
          typeLine: "Instant — Adventure",
          oracleText: "Deal 2 damage.",
          colors: ["R"],
          power: null,
          toughness: null,
          loyalty: null,
          supertypes: [],
          cardTypes: ["Instant"],
          subtypes: ["Adventure"],
          manaSymbols: ["{1}", "{R}"],
          hasVariableMana: false,
          hasPhyrexianMana: false,
          abilityLines: [],
        },
      ],
    };

    const lowMvSelector = {
      anyOf: [{ allOf: [{ kind: "numeric", field: "mana-value", comparison: "lte", value: 2 }] }],
    };
    // On stack, Adventure half has MV 2 & Instant -> matches; on battlefield/library only front face exists -> false.
    expect(matchesSelectorOnCard(lowMvSelector, adventureCard, { zone: "stack" })).toBe(true);
    expect(matchesSelectorOnCard(lowMvSelector, adventureCard, { zone: "battlefield" })).toBe(
      false,
    );
    expect(
      matchesSelectorOnCard(
        { anyOf: [{ allOf: [{ kind: "card-type", operator: "is", value: "Instant" }] }] },
        adventureCard,
        { zone: "library" },
      ),
    ).toBe(false);
    expect(
      matchesSelectorOnCard(
        { anyOf: [{ allOf: [{ kind: "card-type", operator: "is", value: "Instant" }] }] },
        adventureCard,
        { zone: "stack" },
      ),
    ).toBe(true);

    const flyingSel = {
      anyOf: [{ allOf: [{ kind: "keyword", operator: "is", value: "Flying" }] }],
    };
    const nonFlyingSel = {
      anyOf: [{ allOf: [{ kind: "keyword", operator: "is-not", value: "Flying" }] }],
    };
    expect(matchesSelectorOnCard(flyingSel, adventureCard, { zone: "battlefield" })).toBe(true);
    expect(matchesSelectorOnCard(nonFlyingSel, adventureCard, { zone: "battlefield" })).toBe(false);

    // Check plain enter-tapped & grant-land-types projection
    const dryadFacts = {
      schemaVersion: "IntrinsicCardFacts@1" as const,
      oracleId: "dryad-proj-1",
      name: "Tapped Land Fixer",
      layout: "normal",
      manaValue: 0,
      colorIdentity: ["G"],
      producedMana: ["G"],
      keywords: [],
      faces: [
        {
          faceIndex: 0,
          name: "Tapped Land Fixer",
          manaCost: null,
          typeLine: "Land",
          oracleText:
            "Tapped Land Fixer enters tapped.\nLands you control are every basic land type in addition to their other types.",
          colors: [],
          power: null,
          toughness: null,
          loyalty: null,
          abilityLines: [
            {
              lineIndex: 0,
              text: "Tapped Land Fixer enters tapped.",
              kind: "static" as const,
              locator: "face[0].oracleText#line:1",
            },
            {
              lineIndex: 1,
              text: "Lands you control are every basic land type in addition to their other types.",
              kind: "static" as const,
              locator: "face[0].oracleText#line:2",
            },
          ],
        },
      ],
    };
    const profile = {
      schemaVersion: "RuleAlignedIntrinsicProfile@3" as const,
      oracleId: dryadFacts.oracleId,
      abilities: [
        {
          abilityKey: "a0",
          kind: "static" as const,
          origin: { faceIndex: 0, lineIndexes: [0] },
          functionScope: { kind: "zones" as const, zones: ["battlefield" as const] },
          ruleNumbers: ["614.1c"],
          queries: [],
          quantities: [],
          conditions: [],
          instructions: [
            {
              clauseKey: "c0",
              operation: "enter-tapped" as const,
              statement: "Tapped Land Fixer enters tapped.",
              queryKeys: [],
              quantityKeys: [],
              duration: "while-source-battlefield" as const,
            },
          ],
        },
        {
          abilityKey: "a1",
          kind: "static" as const,
          origin: { faceIndex: 0, lineIndexes: [1] },
          functionScope: { kind: "zones" as const, zones: ["battlefield" as const] },
          ruleNumbers: ["305.7"],
          queries: [],
          quantities: [],
          conditions: [],
          instructions: [
            {
              clauseKey: "c0",
              operation: "grant-land-types" as const,
              statement:
                "Lands you control are every basic land type in addition to their other types.",
              queryKeys: [],
              quantityKeys: [],
              duration: "while-source-battlefield" as const,
            },
          ],
        },
      ],
      ruleProcedures: [],
      unmodeledLines: [],
    };
    const profileHash = hash(profile);
    const semanticKey = hash({ oracleId: dryadFacts.oracleId });
    const proj = projectCardCapabilitiesV2({
      facts: dryadFacts,
      card: {
        oracleId: dryadFacts.oracleId,
        sourceId: "test",
        factsHash: hash(dryadFacts),
        semanticKey,
        profileHash,
        profile,
        profileSchemaVersion: "RuleAlignedIntrinsicProfile@3",
        grammarVersion: "rule-aligned-declarations@1",
        producerVersion: "S-20@10.5.0",
        auditVersion: "A-30@7.5.0",
        abilities: profile.abilities.map((a, i) => ({
          definitionId: `intrinsic:${hash({ semanticKey, profileHash, key: a.abilityKey, pointer: `/abilities/${i}` })}`,
          key: a.abilityKey,
          pointer: `/abilities/${i}`,
        })),
        ruleProcedures: [],
      },
    });
    expect(
      proj.expressions.some((e) => e.kind === "entry-replacement" && e.result === "tapped"),
    ).toBe(true);
    expect(
      proj.expressions.some((e) => e.kind === "grant-land-types" && e.preserveExisting === true),
    ).toBe(true);
    expect(proj.coverage.every((c) => c.status === "projected")).toBe(true);
  });
});
