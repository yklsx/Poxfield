import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { IntrinsicFacts } from "@/lib/analysis-v2/intrinsic-semantics/contracts";
import {
  adaptForgeCardIRToCapabilityCard,
  alignForgeAbilityToFaceLines,
  assembleForgeIntrinsicCapabilitySet,
  buildCrPartialFallbackCapabilityCard,
  compileForgeCardAstToIR,
  ForgeCatalogStore,
  lexForgeCardScript,
  normalizeForgeCardKey,
  parseForgeCost,
  parseForgeCountExpr,
  parseForgeSelector,
  parseForgeTokenScript,
  resolveEntrySvarTree,
} from "../index";

describe("Forge Semantic Compiler — Lexer, SVar DAG, Selectors, Costs", () => {
  it("normalizes diacritics, ligatures, and punctuation with Unicode NFD", () => {
    expect(normalizeForgeCardKey("Lórien Revealed")).toBe("lorienrevealed");
    expect(normalizeForgeCardKey("Palantír of Orthanc")).toBe("palantiroforthanc");
    expect(normalizeForgeCardKey("Séance Board")).toBe("seanceboard");
    expect(normalizeForgeCardKey("Æther Vial")).toBe("aethervial");
    expect(normalizeForgeCardKey("Urza’s Saga")).toBe("urzassaga");
  });

  it("splits ALTERNATE multi-face scripts and preserves AlternateMode", () => {
    const script = [
      "Name:Alpha",
      "ManaCost:1 R",
      "Types:Instant",
      "A:SP$ DealDamage | ValidTgts$ Any | NumDmg$ 2 | SpellDescription$ CARDNAME deals 2 damage to any target.",
      "AlternateMode:Split",
      "Oracle:Alpha deals 2 damage to any target.",
      "",
      "ALTERNATE",
      "",
      "Name:Beta",
      "ManaCost:1 U",
      "Types:Instant",
      "A:SP$ Tap | ValidTgts$ Permanent | SubAbility$ DBDraw | SpellDescription$ Tap target permanent. Draw a card.",
      "SVar:DBDraw:DB$ Draw",
      "Oracle:Tap target permanent.\\nDraw a card.",
    ].join("\n");

    const ast = lexForgeCardScript(script, "a/alpha_beta.txt");
    expect(ast.faces).toHaveLength(2);
    expect(ast.faces[0].name).toBe("Alpha");
    expect(ast.faces[0].alternateMode).toBe("Split");
    expect(ast.faces[1].name).toBe("Beta");
    expect(ast.faces[1].svars.DBDraw).toBe("DB$ Draw");
  });

  it("detects and truncates cyclic SVar graphs without infinite recursion", () => {
    const script = [
      "Name:Loop Relic",
      "ManaCost:1",
      "Types:Artifact",
      "A:AB$ Draw | Cost$ T | SubAbility$ LoopA | SpellDescription$ Draw a card.",
      "SVar:LoopA:DB$ Scry | ScryNum$ 1 | SubAbility$ LoopB",
      "SVar:LoopB:DB$ Draw | SubAbility$ LoopA",
    ].join("\n");

    const ast = lexForgeCardScript(script, "l/loop_relic.txt");
    const tree = resolveEntrySvarTree(ast.faces[0].entries[0], ast.faces[0]);
    expect(tree.subAbilities).toHaveLength(1);
    const loopB = tree.subAbilities[0].subAbilities[0];
    expect(loopB.subAbilities[0].cycleTruncated).toBe(true);
  });

  it("parses tokenscripts including dynamic P/T and mana production", () => {
    const construct = parseForgeTokenScript(
      [
        "Name:Construct Token",
        "ManaCost:no cost",
        "Types:Artifact Creature Construct",
        "PT:0/0",
        "S:Mode$ Continuous | Affected$ Card.Self | AddPower$ X | AddToughness$ X",
        "SVar:X:Count$Valid Artifact.YouCtrl",
      ].join("\n"),
      "c_0_0_a_construct_total_artifacts",
    );
    expect(construct.cardTypes).toEqual(["Artifact", "Creature"]);
    expect(construct.subtypes).toEqual(["Construct"]);
    expect(construct.hasDynamicPt).toBe(true);
    expect(construct.producesMana).toBe(false);

    const treasure = parseForgeTokenScript(
      [
        "Name:Treasure Token",
        "ManaCost:no cost",
        "Types:Artifact Treasure",
        "A:AB$ Mana | Cost$ T Sac<1/CARDNAME> | Produced$ Any | Amount$ 1",
      ].join("\n"),
      "c_a_treasure_sac",
    );
    expect(treasure.producesMana).toBe(true);
    expect(treasure.producedManaColors).toEqual(["W", "U", "B", "R", "G"]);
  });

  it("parses complex Forge selectors with OR/AND, negation, printed mana cost, and counters", () => {
    const sagaSel = parseForgeSelector("Artifact.ManaCost0,Artifact.ManaCost1");
    expect(sagaSel.anyOf).toHaveLength(2);
    expect(sagaSel.anyOf[0].allOf).toEqual([
      { kind: "card-type", operator: "is", value: "Artifact" },
      { kind: "numeric", field: "printed-mana-cost", comparison: "eq", value: 0 },
    ]);
    expect(sagaSel.anyOf[1].allOf).toEqual([
      { kind: "card-type", operator: "is", value: "Artifact" },
      { kind: "numeric", field: "printed-mana-cost", comparison: "eq", value: 1 },
    ]);
    expect(sagaSel.structuredCoverage).toBe(1);

    const omoSel = parseForgeSelector("Creature.nonLand+counters_GE1_EVERYTHING+YouCtrl");
    expect(omoSel.anyOf[0].perspective).toBe("you");
    expect(omoSel.anyOf[0].relation).toBe("controlled-by");
    expect(omoSel.anyOf[0].allOf).toContainEqual({
      kind: "card-type",
      operator: "is-not",
      value: "Land",
    });
    expect(omoSel.anyOf[0].allOf).toContainEqual({
      kind: "numeric",
      field: "counters",
      comparison: "gte",
      value: 1,
      counterType: "EVERYTHING",
    });
  });

  it("parses compound activation costs and SVar count expressions", () => {
    const cost = parseForgeCost("2 G T PayLife<1> Sac<1/Creature> ExileFromGrave<2/Card>");
    expect(cost.tapsSelf).toBe(true);
    expect(cost.totalManaValue).toBe(3);
    expect(cost.items.some((i) => i.kind === "pay-life" && i.amount === 1)).toBe(true);
    expect(cost.items.some((i) => i.kind === "sacrifice" && !i.isSelf)).toBe(true);
    expect(cost.items.some((i) => i.kind === "exile" && i.fromZone === "graveyard" && i.count === 2)).toBe(true);

    const count = parseForgeCountExpr("X", { X: "Count$Valid Artifact.YouCtrl" });
    expect(count.kind).toBe("valid-count");
  });
});

describe("Forge Semantic Compiler — Verb Lowering, Adapter, and SQLite Store", () => {
  it("lowers Saga chapters, delayed card advantage, ChangeZone matrix, and preserves Tier 3 unmapped verbs", () => {
    const tokenMap = new Map([
      [
        "c_0_0_a_construct_total_artifacts",
        parseForgeTokenScript(
          "Name:Construct Token\nTypes:Artifact Creature Construct\nPT:0/0\n",
          "c_0_0_a_construct_total_artifacts",
        ),
      ],
    ]);

    const syntheticSaga = lexForgeCardScript(
      [
        "Name:Synthetic Foundry Saga",
        "ManaCost:no cost",
        "Types:Enchantment Land Saga",
        "K:Chapter:3:Ch1,Ch2,Ch3",
        "SVar:Ch1:DB$ Animate | Defined$ Self | Abilities$ ABMana | Duration$ Permanent | SpellDescription$ CARDNAME gains \"{T}: Add {C}.\"",
        "SVar:ABMana:AB$ Mana | Cost$ T | Produced$ C | SpellDescription$ Add {C}.",
        "SVar:Ch2:DB$ Animate | Defined$ Self | Abilities$ ABToken | Duration$ Permanent | SpellDescription$ CARDNAME gains \"{2}, {T}: Create a 0/0 Construct token.\"",
        "SVar:ABToken:AB$ Token | Cost$ 2 T | TokenScript$ c_0_0_a_construct_total_artifacts",
        "SVar:Ch3:DB$ ChangeZone | Origin$ Library | Destination$ Battlefield | ChangeType$ Artifact.ManaCost0,Artifact.ManaCost1 | ChangeNum$ 1 | SpellDescription$ Search your library for an artifact card with mana cost {0} or {1}, put it onto the battlefield, then shuffle.",
        "A:AB$ CustomUnknownVerb | Cost$ 1 | SpellDescription$ Do something exotic.",
      ].join("\n"),
      "s/synthetic_foundry_saga.txt",
    );

    const ir = compileForgeCardAstToIR({
      oracleId: "11111111-1111-4111-8111-111111111111",
      cardName: "Synthetic Foundry Saga",
      layout: "saga",
      forgeCommitSha: "deadbeef",
      ast: syntheticSaga,
      tokenMap,
    });

    expect(ir.summary.hasManaProduction).toBe(true);
    expect(ir.summary.hasTutor).toBe(true);
    expect(ir.summary.unmappedAbilities).toBe(1);
    expect(ir.faces[0].unmappedAbilities[0].forgeVerb).toBe("CustomUnknownVerb");

    const facts: IntrinsicFacts = {
      schemaVersion: "IntrinsicCardFacts@1",
      oracleId: "11111111-1111-4111-8111-111111111111",
      name: "Synthetic Foundry Saga",
      layout: "saga",
      manaValue: 0,
      colorIdentity: [],
      producedMana: ["C"],
      keywords: [],
      faces: [
        {
          faceIndex: 0,
          name: "Synthetic Foundry Saga",
          manaCost: null,
          colors: [],
          typeLine: "Enchantment Land — Saga",
          oracleText:
            "I — Synthetic Foundry Saga gains \"{T}: Add {C}.\"\nII — Synthetic Foundry Saga gains \"{2}, {T}: Create a 0/0 Construct token.\"\nIII — Search your library for an artifact card with mana cost {0} or {1}, put it onto the battlefield, then shuffle.\n{1}: Do something exotic.",
          power: null,
          toughness: null,
          loyalty: null,
          abilityLines: [
            {
              lineIndex: 0,
              kind: "triggered",
              locator: "face[0].oracleText#line:1",
              text: "I — Synthetic Foundry Saga gains \"{T}: Add {C}.\"",
            },
            {
              lineIndex: 1,
              kind: "triggered",
              locator: "face[0].oracleText#line:2",
              text: "II — Synthetic Foundry Saga gains \"{2}, {T}: Create a 0/0 Construct token.\"",
            },
            {
              lineIndex: 2,
              kind: "triggered",
              locator: "face[0].oracleText#line:3",
              text: "III — Search your library for an artifact card with mana cost {0} or {1}, put it onto the battlefield, then shuffle.",
            },
            {
              lineIndex: 3,
              kind: "activated",
              locator: "face[0].oracleText#line:4",
              text: "{1}: Do something exotic.",
            },
          ],
        },
      ],
    };

    const adapted = adaptForgeCardIRToCapabilityCard({
      ir,
      facts,
      sourceId: "forge:test",
    });

    expect(adapted.alignment.matchedByText).toBeGreaterThanOrEqual(3);
    expect(adapted.card.profile.schemaVersion).toBe("RuleAlignedIntrinsicProfile@18");
    expect(adapted.card.ruleProcedures).toHaveLength(1);
    expect(adapted.unmodeledLineCount).toBe(1);

    const capSet = assembleForgeIntrinsicCapabilitySet({
      cards: [adapted.card],
      forgeCommitSha: "deadbeef",
    });
    expect(capSet.schemaVersion).toBe("IntrinsicCapabilitySet@1");
    expect(capSet.cards).toHaveLength(1);
  });

  it("produces schema-valid CR partial fallback without crashing on missing cards", () => {
    const facts: IntrinsicFacts = {
      schemaVersion: "IntrinsicCardFacts@1",
      oracleId: "22222222-2222-4222-8222-222222222222",
      name: "Missing Longtail Card",
      layout: "normal",
      manaValue: 3,
      colorIdentity: ["G"],
      producedMana: [],
      keywords: [],
      faces: [
        {
          faceIndex: 0,
          name: "Missing Longtail Card",
          manaCost: "{2}{G}",
          colors: ["G"],
          typeLine: "Creature — Elf",
          oracleText: "When this creature enters, put a sticker on it.",
          power: "2",
          toughness: "2",
          loyalty: null,
          abilityLines: [
            {
              lineIndex: 0,
              kind: "triggered",
              locator: "face[0].oracleText#line:1",
              text: "When this creature enters, put a sticker on it.",
            },
          ],
        },
      ],
    };

    const fallback = buildCrPartialFallbackCapabilityCard({
      facts,
      sourceId: "forge-cr-fallback:test",
    });
    expect(fallback.source).toBe("cr-partial-fallback");
    expect(fallback.unmodeledLineCount).toBe(1);
    expect(fallback.card.profile.abilities).toHaveLength(0);
  });

  it("aligns descriptions against D-10 ability lines and persists cleanly in ForgeCatalogStore", () => {
    const aligned = alignForgeAbilityToFaceLines("Exile target creature.", [
      { lineIndex: 0, text: "Exile target creature. Its controller gains life equal to its power." },
      { lineIndex: 1, text: "Flashback {W}" },
    ]);
    expect(aligned).toEqual({ lineIndexes: [0], matched: true });

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pox-forge-store-"));
    const dbPath = path.join(tmpDir, "forge-catalog-v1.sqlite");
    try {
      const ast = lexForgeCardScript(
        "Name:Test Bolt\nManaCost:R\nTypes:Instant\nA:SP$ DealDamage | ValidTgts$ Any | NumDmg$ 3 | SpellDescription$ Deal 3 damage to any target.",
        "t/test_bolt.txt",
      );
      const ir = compileForgeCardAstToIR({
        oracleId: "33333333-3333-4333-8333-333333333333",
        cardName: "Test Bolt",
        layout: "normal",
        forgeCommitSha: "abc123",
        ast,
      });

      const store = new ForgeCatalogStore(dbPath);
      store.writeCatalog({
        manifest: {
          schemaVersion: "ForgeCatalogManifest@1",
          compilerVersion: "1.0.0",
          forgeCommitSha: "abc123",
          compiledAt: "2026-12-25T00:00:00.000Z",
          totalForgeScripts: 1,
          totalTokenScripts: 0,
          totalCommanderLegalCards: 1,
          matchedCards: 1,
          missingCards: 0,
          matchRate: 1,
          mappedAbilityRate: 1,
          totalAbilities: 1,
          mappedAbilities: 1,
          unmappedAbilities: 0,
        },
        cards: [ir],
        missing: [],
      });
      store.close();

      const ro = new ForgeCatalogStore(dbPath, { readonly: true });
      const fetched = ro.getByOracleId("33333333-3333-4333-8333-333333333333");
      expect(fetched?.cardName).toBe("Test Bolt");
      expect(fetched?.summary.hasInteraction).toBe(true);
      expect(ro.getManifest()?.matchedCards).toBe(1);
      ro.close();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("lowers AddTrigger$ granted triggers, S:UntapOtherPlayer, S:ActivateAbilityAsIfHaste, S:IgnoreLegendRule, Endure, AddOrRemoveCounter, and EachDamage", () => {
    const grantedTrigAst = lexForgeCardScript(
      `
Name:Synthetic Umbra Aura
ManaCost:2 G G
Types:Enchantment Aura
S:Mode$ Continuous | AffectedDefined$ Enchanted | AddPower$ 2 | AddToughness$ 2 | AddTrigger$ TrigUntap | Description$ Enchanted creature gets +2/+2 and has "Whenever this creature attacks, untap all lands you control."
SVar:TrigUntap:Mode$ Attacks | ValidCard$ Card.Self | Execute$ UntapLands
SVar:UntapLands:DB$ UntapAll | ValidCards$ Land.YouCtrl
`,
      "synthetic/umbra.txt",
    );
    const umbraIr = compileForgeCardAstToIR({
      oracleId: "44444444-4444-4444-8444-444444444444",
      cardName: "Synthetic Umbra Aura",
      layout: "normal",
      forgeCommitSha: "abc123",
      ast: grantedTrigAst,
    });
    expect(umbraIr.summary.unmappedAbilities).toBe(0);
    expect(
      umbraIr.faces[0].abilities.some((ab) =>
        ab.operations.some(
          (op) =>
            op.op === "grant-ability" && op.subOps?.some((sub) => sub.op === "untap"),
        ),
      ),
    ).toBe(true);

    const staticAst = lexForgeCardScript(
      `
Name:Synthetic Untap Muse
ManaCost:3 G G
Types:Creature Spirit
PT:2/4
S:Mode$ UntapOtherPlayer | ValidCard$ Permanent.YouCtrl | Description$ Untap all permanents you control during each other player's untap step.
S:Mode$ ActivateAbilityAsIfHaste | ValidCard$ Creature.YouCtrl | Description$ You may activate abilities of creatures you control as though those creatures had haste.
S:Mode$ IgnoreLegendRule | ValidCard$ Permanent.YouCtrl | Description$ The "legend rule" doesn't apply to permanents you control.
A:AB$ AddOrRemoveCounter | Cost$ 1 | ValidTgts$ Permanent | CounterNum$ 1 | SpellDescription$ Add or remove a counter.
A:SP$ EachDamage | ValidCards$ Creature | NumDmg$ 2 | SpellDescription$ Each creature deals damage.
`,
      "synthetic/muse.txt",
    );
    const museIr = compileForgeCardAstToIR({
      oracleId: "55555555-5555-4555-8555-555555555555",
      cardName: "Synthetic Untap Muse",
      layout: "normal",
      forgeCommitSha: "abc123",
      ast: staticAst,
    });
    expect(museIr.summary.unmappedAbilities).toBe(0);
    const ops = museIr.faces[0].abilities.flatMap((a) => a.operations.map((o) => o.op));
    expect(ops).toContain("untap");
    expect(ops).toContain("grant-ability");
    expect(ops).toContain("replacement-skip-or-modify");
    expect(ops).toContain("put-counter");
    expect(ops).toContain("interaction-damage");
  });

  it("projects M3-faithful @18 declarations for tapped mana rocks, tutors, cantrips, and protection equipment", () => {
    // 1. Tapped mana rock line alignment preserves mana symbols ({T}: Add {C}{C}.)
    const rockAligned = alignForgeAbilityToFaceLines(
      "Add {C}{C}.",
      [
        { lineIndex: 0, text: "This artifact enters tapped." },
        { lineIndex: 1, text: "{T}: Add {C}{C}." },
      ],
      undefined,
      "Synthetic Powerstone",
    );
    expect(rockAligned).toEqual({ lineIndexes: [1], matched: true });

    // 2. Top-of-library tutor emits exact CR order: search -> reveal-select -> shuffle -> move-zone + lose-life
    const tutorAst = lexForgeCardScript(
      `
Name:Synthetic Top Tutor
ManaCost:B
Types:Instant
A:SP$ ChangeZone | Origin$ Library | Destination$ Library | LibraryPosition$ 0 | ChangeType$ Artifact | ChangeNum$ 1 | SubAbility$ DBLose | SpellDescription$ Search your library for an artifact card, reveal it, then shuffle and put that card on top. You lose 2 life.
SVar:DBLose:DB$ LoseLife | Defined$ You | LifeAmount$ 2
`,
      "synthetic/tutor.txt",
    );
    const tutorIr = compileForgeCardAstToIR({
      oracleId: "66666666-6666-4666-8666-666666666666",
      cardName: "Synthetic Top Tutor",
      layout: "normal",
      forgeCommitSha: "abc123",
      ast: tutorAst,
    });
    const tutorAdapted = adaptForgeCardIRToCapabilityCard({
      ir: tutorIr,
      sourceId: "forge:test",
      facts: {
        schemaVersion: "IntrinsicCardFacts@1",
        oracleId: "66666666-6666-4666-8666-666666666666",
        name: "Synthetic Top Tutor",
        layout: "normal",
        manaValue: 1,
        colorIdentity: ["B"],
        producedMana: [],
        keywords: [],
        faces: [
          {
            faceIndex: 0,
            name: "Synthetic Top Tutor",
            manaCost: "{B}",
            colors: ["B"],
            typeLine: "Instant",
            oracleText:
              "Search your library for an artifact card, reveal it, then shuffle and put that card on top. You lose 2 life.",
            power: null,
            toughness: null,
            loyalty: null,
            abilityLines: [
              {
                lineIndex: 0,
                kind: "spell",
                locator: "face[0].oracleText#line:1",
                text: "Search your library for an artifact card, reveal it, then shuffle and put that card on top. You lose 2 life.",
              },
            ],
          },
        ],
      },
    });
    expect(tutorAdapted.card.profile.schemaVersion).toBe("RuleAlignedIntrinsicProfile@18");
    if (tutorAdapted.card.profile.schemaVersion !== "RuleAlignedIntrinsicProfile@18") {
      throw new Error("expected @18");
    }
    const tutorOps = tutorAdapted.card.profile.abilities[0].instructions.map((i) => i.operation);
    expect(tutorOps).toEqual(["search", "reveal-select", "shuffle", "move-zone", "lose-life"]);
    expect(tutorAdapted.card.profile.abilities[0].instructions[4].statement).toBe("You lose 2 life.");

    // 3. Surveil cantrip spans multi-line spell text with `surveil` + controller query + normalized `draw`
    const cantripAst = lexForgeCardScript(
      `
Name:Synthetic Surveil Cantrip
ManaCost:U
Types:Instant
A:SP$ Surveil | Amount$ 1 | SubAbility$ DBDraw | SpellDescription$ Surveil 1.
SVar:DBDraw:DB$ Draw | Defined$ You | NumCards$ 1 | SpellDescription$ Draw a card.
`,
      "synthetic/cantrip.txt",
    );
    const cantripIr = compileForgeCardAstToIR({
      oracleId: "77777777-7777-4777-8777-777777777777",
      cardName: "Synthetic Surveil Cantrip",
      layout: "normal",
      forgeCommitSha: "abc123",
      ast: cantripAst,
    });
    const cantripAdapted = adaptForgeCardIRToCapabilityCard({
      ir: cantripIr,
      sourceId: "forge:test",
      facts: {
        schemaVersion: "IntrinsicCardFacts@1",
        oracleId: "77777777-7777-4777-8777-777777777777",
        name: "Synthetic Surveil Cantrip",
        layout: "normal",
        manaValue: 1,
        colorIdentity: ["U"],
        producedMana: [],
        keywords: [],
        faces: [
          {
            faceIndex: 0,
            name: "Synthetic Surveil Cantrip",
            manaCost: "{U}",
            colors: ["U"],
            typeLine: "Instant",
            oracleText: "Surveil 1.\nDraw a card.",
            power: null,
            toughness: null,
            loyalty: null,
            abilityLines: [
              { lineIndex: 0, kind: "spell", locator: "face[0].oracleText#line:1", text: "Surveil 1." },
              { lineIndex: 1, kind: "spell", locator: "face[0].oracleText#line:2", text: "Draw a card." },
            ],
          },
        ],
      },
    });
    if (cantripAdapted.card.profile.schemaVersion !== "RuleAlignedIntrinsicProfile@18") {
      throw new Error("expected @18");
    }
    expect(cantripAdapted.card.profile.abilities[0].origin.lineIndexes).toEqual([0, 1]);
    expect(cantripAdapted.card.profile.abilities[0].instructions.map((i) => i.operation)).toEqual([
      "surveil",
      "draw",
    ]);

    // 4. Equipment `K:Equip:1` -> sorcery activated `attach` + static `grant-keyword` (`hexproof` + `haste`)
    const equipAst = lexForgeCardScript(
      `
Name:Synthetic Boots
ManaCost:2
Types:Artifact Equipment
K:Equip:1
S:Mode$ Continuous | Affected$ Creature.EquippedBy | AddKeyword$ Haste & Hexproof | Description$ Equipped creature has hexproof and haste.
`,
      "synthetic/boots.txt",
    );
    const equipIr = compileForgeCardAstToIR({
      oracleId: "88888888-8888-4888-8888-888888888888",
      cardName: "Synthetic Boots",
      layout: "normal",
      forgeCommitSha: "abc123",
      ast: equipAst,
    });
    const equipAdapted = adaptForgeCardIRToCapabilityCard({
      ir: equipIr,
      sourceId: "forge:test",
      facts: {
        schemaVersion: "IntrinsicCardFacts@1",
        oracleId: "88888888-8888-4888-8888-888888888888",
        name: "Synthetic Boots",
        layout: "normal",
        manaValue: 2,
        colorIdentity: [],
        producedMana: [],
        keywords: ["Equip"],
        faces: [
          {
            faceIndex: 0,
            name: "Synthetic Boots",
            manaCost: "{2}",
            colors: [],
            typeLine: "Artifact — Equipment",
            oracleText: "Equipped creature has hexproof and haste.\nEquip {1}",
            power: null,
            toughness: null,
            loyalty: null,
            abilityLines: [
              {
                lineIndex: 0,
                kind: "static",
                locator: "face[0].oracleText#line:1",
                text: "Equipped creature has hexproof and haste.",
              },
              {
                lineIndex: 1,
                kind: "activated",
                locator: "face[0].oracleText#line:2",
                text: "Equip {1}",
              },
            ],
          },
        ],
      },
    });
    expect(equipAdapted.unmodeledLineCount).toBe(0);
    if (equipAdapted.card.profile.schemaVersion !== "RuleAlignedIntrinsicProfile@18") {
      throw new Error("expected @18");
    }
    const equipActivated = equipAdapted.card.profile.abilities.find((a) => a.kind === "activated");
    const equipStatic = equipAdapted.card.profile.abilities.find((a) => a.kind === "static");
    expect(equipActivated?.instructions[0].operation).toBe("attach");
    expect(equipStatic?.instructions.map((i) => i.operation)).toEqual([
      "grant-keyword",
      "grant-keyword",
    ]);
  });
});
