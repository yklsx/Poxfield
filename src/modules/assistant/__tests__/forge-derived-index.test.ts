import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import {
  CARD_FACE_POLICY,
  CARD_SCHEMA_VERSION,
  DEFAULT_PRINTING_POLICY,
  createCardDataSchema,
} from "@/modules/data-foundation/scryfall-card-data";
import {
  ForgeCatalogStore,
  compileForgeCardAstToIR,
  lexForgeCardScript,
} from "@/modules/data-foundation/forge-compiler";
import {
  ASSISTANT_DERIVED_INDEX_SCHEMA_VERSION,
  ensureDerivedAssistantIndex,
  parseForgeHintExpressions,
} from "../retrieval/derived-index";
import {
  buildDeterministicBaselineQueries,
  queryDeckForgeHintProfile,
  searchLocalCards,
} from "../retrieval/candidate-retriever";

type SyntheticEntry = {
  oracleId: string;
  name: string;
  manaCost?: string | null;
  cmc: number;
  colors?: string[];
  identity: string[];
  produced?: string[];
  typeLine: string;
  oracleText: string;
  rank: number;
  priceUsd: string;
  forgeScript: string;
};

function createTempSyntheticWorld(entries: SyntheticEntry[]): {
  tmpDir: string;
  cardsDb: Database.Database;
  forgeCatalogPath: string;
  indexPath: string;
  cleanup: () => void;
} {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pox-wave3-assistant-"));
  const cardsDb = new Database(":memory:");
  createCardDataSchema(cardsDb);
  const putMeta = cardsDb.prepare("INSERT OR REPLACE INTO meta(key, value) VALUES (?, ?)");
  putMeta.run("bulk_updated_at", "2026-12-25T00:00:00.000Z");
  putMeta.run("cards_content_hash", "c".repeat(64));
  putMeta.run("cards_schema_version", CARD_SCHEMA_VERSION);
  putMeta.run("card_face_policy", CARD_FACE_POLICY);
  putMeta.run("default_printing_policy", DEFAULT_PRINTING_POLICY);

  const insertCard = cardsDb.prepare(
    `INSERT INTO cards (
      oracle_id, name, normalized_name, mana_cost, cmc, colors, color_identity,
      produced_mana, type_line, oracle_text, keywords, power, toughness, loyalty,
      layout, edhrec_rank, image_small, image_normal, image_png, image_art_crop,
      price_usd, legal_commander, released_at, updated_at, default_printing_id,
      default_rank, face_data
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );

  const compiled = entries.map((e) => {
    insertCard.run(
      e.oracleId,
      e.name,
      e.name.toLowerCase(),
      e.manaCost ?? null,
      e.cmc,
      JSON.stringify(e.colors ?? []),
      JSON.stringify(e.identity),
      JSON.stringify(e.produced ?? []),
      e.typeLine,
      e.oracleText,
      "[]",
      null,
      null,
      null,
      "normal",
      e.rank,
      null,
      null,
      null,
      null,
      e.priceUsd,
      1,
      "2026-01-01",
      "2026-12-25T00:00:00.000Z",
      `p-${e.oracleId}`,
      1,
      JSON.stringify([
        {
          name: e.name,
          manaCost: e.manaCost ?? null,
          typeLine: e.typeLine,
          oracleText: e.oracleText,
          colors: e.colors ?? [],
        },
      ]),
    );
    const ast = lexForgeCardScript(e.forgeScript, `synthetic/${e.oracleId}.txt`);
    return compileForgeCardAstToIR({
      ast,
      oracleId: e.oracleId,
      cardName: e.name,
      layout: "normal",
      forgeCommitSha: "0".repeat(40),
    });
  });

  const forgeCatalogPath = path.join(tmpDir, "forge-catalog-v1.sqlite");
  const store = new ForgeCatalogStore(forgeCatalogPath);
  const mappedAbilities = compiled.reduce((s, c) => s + c.summary.mappedAbilities, 0);
  const totalAbilities = compiled.reduce((s, c) => s + c.summary.totalAbilities, 0);
  store.writeCatalog({
    manifest: {
      schemaVersion: "ForgeCatalogManifest@1",
      compilerVersion: "1.0.0",
      forgeCommitSha: "0".repeat(40),
      compiledAt: "2026-12-25T00:00:00.000Z",
      totalForgeScripts: compiled.length,
      totalTokenScripts: 0,
      totalCommanderLegalCards: compiled.length,
      matchedCards: compiled.length,
      missingCards: 0,
      matchRate: 1,
      mappedAbilityRate: totalAbilities > 0 ? mappedAbilities / totalAbilities : 1,
      totalAbilities,
      mappedAbilities,
      unmappedAbilities: Math.max(0, totalAbilities - mappedAbilities),
    },
    cards: compiled,
    missing: [],
  });
  store.close();

  const indexPath = path.join(tmpDir, "assistant-index.sqlite");
  return {
    tmpDir,
    cardsDb,
    forgeCatalogPath,
    indexPath,
    cleanup: () => {
      cardsDb.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

describe("Wave 3 — AssistantDerivedIndex@5 & Forge Bidirectional Synergy Search", () => {
  it("normalizes compound Forge DeckHas/DeckNeeds/DeckHints expressions into clean player-safe slugs", () => {
    const parsed = parseForgeHintExpressions([
      "Ability$Surveil|Graveyard",
      "Keyword$Madness & Ability$Delirium",
      "Ability$Mana.Colorless|Token",
      "Type$Instant|Sorcery",
      "Ability$LifeGain",
    ]);
    expect(parsed).toEqual([
      { facet: "ability", value: "surveil" },
      { facet: "ability", value: "graveyard" },
      { facet: "keyword", value: "madness" },
      { facet: "ability", value: "delirium" },
      { facet: "ability", value: "colorless-mana" },
      { facet: "ability", value: "token" },
      { facet: "type", value: "instant" },
      { facet: "type", value: "sorcery" },
      { facet: "ability", value: "life-gain" },
    ]);
    // Guarantee zero raw Forge DSL tokens (`$`) leak into normalized values
    expect(parsed.every((p) => !p.value.includes("$"))).toBe(true);
  });

  it("indexes ForgeCardIR role tags, DeckHas/DeckNeeds/DeckHints, boosts commander synergy, and penalizes parasitic Snow needs", () => {
    const world = createTempSyntheticWorld([
      {
        oracleId: "cmd-enigma",
        name: "Synthetic Counter Commander",
        manaCost: "{1}{W}{B}{G}",
        cmc: 4,
        colors: ["W", "B", "G"],
        identity: ["W", "B", "G"],
        typeLine: "Legendary Creature — Nightmare",
        oracleText: "Remove three counters from among creatures you control: Return a permanent card from your graveyard.",
        rank: 100,
        priceUsd: "2.00",
        forgeScript: `
Name:Synthetic Counter Commander
ManaCost:1 W B G
Types:Legendary Creature Nightmare
PT:3/3
A:AB$ Mill | Cost$ 3 RemoveAnyCounter<3/Any/Creature> | Defined$ You | NumCards$ 3 | SubAbility$ DBRet | SpellDescription$ Mill three cards.
SVar:DBRet:DB$ ChangeZone | Origin$ Graveyard | Destination$ Battlefield | ChangeType$ Permanent.YouOwn+cmcLE3 | ChangeNum$ 1
DeckNeeds:Ability$Counters
DeckHints:Ability$Graveyard
`,
      },
      {
        oracleId: "cand-free-sac",
        name: "Synthetic Free Altar",
        manaCost: "{B}",
        cmc: 1,
        colors: ["B"],
        identity: ["B"],
        typeLine: "Creature — Zombie",
        oracleText: "Sacrifice a creature: Put a +1/+1 counter on Synthetic Free Altar.",
        rank: 500,
        priceUsd: "1.50",
        forgeScript: `
Name:Synthetic Free Altar
ManaCost:B
Types:Creature Zombie
PT:1/1
A:AB$ PutCounter | Cost$ Sac<1/Creature> | Defined$ Self | CounterType$ P1P1 | CounterNum$ 1 | SpellDescription$ Put a +1/+1 counter on CARDNAME.
DeckHas:Ability$Counters|Sacrifice
`,
      },
      {
        oracleId: "cand-parasitic-snow",
        name: "Synthetic Snow Payoff",
        manaCost: "{1}{G}",
        cmc: 2,
        colors: ["G"],
        identity: ["G"],
        typeLine: "Creature — Elf",
        oracleText: "Put a +1/+1 counter on target snow permanent.",
        rank: 200, // Better raw EDHREC rank than Synthetic Free Altar, but parasitic!
        priceUsd: "1.00",
        forgeScript: `
Name:Synthetic Snow Payoff
ManaCost:1 G
Types:Creature Elf
PT:2/2
A:AB$ PutCounter | Cost$ 1 | ValidTgts$ Permanent.Snow | CounterType$ P1P1 | CounterNum$ 1 | SpellDescription$ Put a +1/+1 counter on target snow permanent.
DeckNeeds:Type$Snow
`,
      },
      {
        oracleId: "cand-doubler",
        name: "Synthetic Doubler",
        manaCost: "{4}{G}",
        cmc: 5,
        colors: ["G"],
        identity: ["G"],
        typeLine: "Enchantment",
        oracleText: "If an effect would put one or more counters on a permanent you control, it puts twice that many counters instead.",
        rank: 300,
        priceUsd: "12.00",
        forgeScript: `
Name:Synthetic Doubler
ManaCost:4 G
Types:Enchantment
R:Event$ AddCounter | ValidCard$ Permanent.YouCtrl | ReplaceWith$ DoubleCounters | Description$ Double counters.
SVar:DoubleCounters:DB$ ReplaceEffect | VarName$ CounterNum | VarValue$ Twice
DeckHas:Ability$Counters
`,
      },
    ]);

    try {
      const derivedDb = ensureDerivedAssistantIndex(world.cardsDb, {
        indexPath: world.indexPath,
        forgeCatalogPath: world.forgeCatalogPath,
      });
      try {
        const schemaVer = (
          derivedDb.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as {
            value: string;
          }
        ).value;
        expect(schemaVer).toBe(ASSISTANT_DERIVED_INDEX_SCHEMA_VERSION);

        const profile = queryDeckForgeHintProfile(
          derivedDb,
          world.cardsDb,
          ["cmd-enigma"],
          ["cmd-enigma"],
        );
        expect(profile.commanderNeeds).toEqual(["ability:counters", "ability:graveyard"]);
        expect(profile.commanderNeedSlugs).toEqual(["counters", "graveyard"]);

        // 1. Role tag filter for new Forge-native `free-sac-outlet`
        const sacPool = searchLocalCards({
          db: world.cardsDb,
          derivedIndexDb: derivedDb,
          allowedColorIdentity: ["W", "B", "G"],
          existingDeckOracleIds: new Set(["cmd-enigma"]),
          banOracleIds: new Set(),
          banCategories: new Set(),
          primaryGoal: "preserve-theme",
          queries: [
            {
              queryId: "q-free-sac",
              purpose: "Free repeatable sacrifice outlets",
              targetGoal: "preserve-theme",
              roleTags: ["free-sac-outlet"],
              limit: 8,
            },
          ],
          commanderPolicyVersion: "commander-2026-01-01",
          bracketPolicyVersion: "bracket-2026-12-14",
        });
        expect(sacPool.candidates.map((c) => c.oracleId)).toEqual(["cand-free-sac"]);
        expect(sacPool.candidates[0].roleTags).toContain("free-sac-outlet");
        expect(sacPool.candidates[0].roleTags).toContain("counter-synergy");

        // 2. Bidirectional ranking: DeckHas matching commanderNeeds beats higher-ranked parasitic DeckNeeds:Type$Snow!
        const counterPool = searchLocalCards({
          db: world.cardsDb,
          derivedIndexDb: derivedDb,
          allowedColorIdentity: ["W", "B", "G"],
          existingDeckOracleIds: new Set(["cmd-enigma"]),
          banOracleIds: new Set(),
          banCategories: new Set(),
          primaryGoal: "preserve-theme",
          queries: [
            {
              queryId: "q-counters",
              purpose: "Counter synergy cards",
              targetGoal: "preserve-theme",
              roleTags: ["counter-synergy"],
              limit: 8,
            },
          ],
          deckAffinity: { forgeHintProfile: profile },
          commanderPolicyVersion: "commander-2026-01-01",
          bracketPolicyVersion: "bracket-2026-12-14",
        });
        const rankedIds = counterPool.candidates.map((c) => c.oracleId);
        expect(rankedIds.indexOf("cand-free-sac")).toBeLessThan(
          rankedIds.indexOf("cand-parasitic-snow"),
        );

        // 3. Explicit `forgeSynergyTags` query matches `DeckHas` cleanly and excludes parasitic Snow card
        const forgeTagPool = searchLocalCards({
          db: world.cardsDb,
          derivedIndexDb: derivedDb,
          allowedColorIdentity: ["W", "B", "G"],
          existingDeckOracleIds: new Set(["cmd-enigma"]),
          banOracleIds: new Set(),
          banCategories: new Set(),
          primaryGoal: "preserve-theme",
          queries: buildDeterministicBaselineQueries({
            primaryGoal: "preserve-theme",
            allowedColorIdentity: ["W", "B", "G"],
            missingInteractionAxes: [],
            hasAlwaysTappedLands: false,
            commanderForgeNeedSlugs: profile.commanderNeedSlugs,
          }),
          deckAffinity: { forgeHintProfile: profile },
          commanderPolicyVersion: "commander-2026-01-01",
          bracketPolicyVersion: "bracket-2026-12-14",
        });
        expect(forgeTagPool.candidates.map((c) => c.oracleId)).toEqual(["cand-free-sac"]);
      } finally {
        derivedDb.close();
      }
    } finally {
      world.cleanup();
    }
  });

  it("degrades gracefully when forge-catalog-v1.sqlite is absent (zero crash in offline synthetic tests)", () => {
    const world = createTempSyntheticWorld([
      {
        oracleId: "basic-draw",
        name: "Synthetic Cantrip",
        manaCost: "{U}",
        cmc: 1,
        colors: ["U"],
        identity: ["U"],
        typeLine: "Instant",
        oracleText: "Draw a card.",
        rank: 50,
        priceUsd: "0.25",
        forgeScript: `
Name:Synthetic Cantrip
ManaCost:U
Types:Instant
A:SP$ Draw | Defined$ You | NumCards$ 1 | SpellDescription$ Draw a card.
`,
      },
    ]);
    try {
      const derivedDb = ensureDerivedAssistantIndex(world.cardsDb, {
        indexPath: world.indexPath,
        forgeCatalogPath: null,
      });
      try {
        const meta = Object.fromEntries(
          (derivedDb.prepare("SELECT key, value FROM meta").all() as Array<{ key: string; value: string }>).map(
            (r) => [r.key, r.value],
          ),
        );
        expect(meta.schema_version).toBe(ASSISTANT_DERIVED_INDEX_SCHEMA_VERSION);
        expect(meta.forge_catalog_hash).toBe("none");
        expect(meta.forge_cards_indexed).toBe("0");
        const profile = queryDeckForgeHintProfile(derivedDb, world.cardsDb, ["basic-draw"], ["basic-draw"]);
        expect(profile.commanderNeeds).toEqual([]);
      } finally {
        derivedDb.close();
      }
    } finally {
      world.cleanup();
    }
  });
});
