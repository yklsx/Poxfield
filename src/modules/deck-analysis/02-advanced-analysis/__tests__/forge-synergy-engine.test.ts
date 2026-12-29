import { describe, expect, it } from "vitest";
import { createSemanticArtifactHash as hash } from "@/lib/workflow/semantic-cache";
import type {
  CommanderPolicy,
  ResolvedDeckCard,
  ResolvedDeckDraft,
  ResolvedDeckSnapshot,
} from "@/lib/workflow/contracts";
import { collectIntrinsicFacts } from "@/lib/analysis-v2/intrinsic-semantics/contracts";
import { extractCardFactsV2 } from "@/modules/data-foundation/card-facts-v2";
import {
  adaptForgeCardIRToCapabilityCard,
  compileForgeCardAstToIR,
  lexForgeCardScript,
  type ForgeCardIR,
  type ForgeTokenSpec,
} from "@/modules/data-foundation/forge-compiler";
import {
  buildBasicAnalysisV2,
  type RoleAwareBasicHandoff as BasicAnalysisHandoffV7,
} from "../../01-basic-analysis/basic-v2";
import { extractForgeTutorCostAndTiming } from "../../01-basic-analysis/basic/forge-stage-extraction";
import { buildMechanismsV2 } from "../synergies/mechanism-engine-v2";
import { collectForgeUnmappedOracleHints } from "../engine-discovery/engine-discovery-v1";

const POLICY: CommanderPolicy = {
  version: "commander-test@1",
  format: "commander",
  effectiveFrom: "2026-01-01T00:00:00Z",
  effectiveThrough: null,
  deckSize: 100,
  maximumCommanders: 2,
  bannedOracleIds: [],
};

const SYNTHETIC_TOKEN_MAP = new Map<string, ForgeTokenSpec>([
  [
    "g_1_1_saproling",
    {
      scriptId: "g_1_1_saproling",
      name: "Saproling",
      colors: ["G"],
      types: ["Creature", "Saproling"],
      supertypes: [],
      cardTypes: ["Creature"],
      subtypes: ["Saproling"],
      power: "1",
      toughness: "1",
      hasDynamicPt: false,
      keywords: [],
      producesMana: false,
      producedManaColors: [],
      oracle: null,
    },
  ],
]);

type SyntheticSpec = {
  oracleId: string;
  name: string;
  zone?: "command" | "main";
  manaCost?: string | null;
  manaValue?: number;
  typeLine: string;
  oracleText: string;
  colors?: string[];
  colorIdentity?: string[];
  power?: string | null;
  toughness?: string | null;
  forgeScript: string;
};

function buildSyntheticCard(spec: SyntheticSpec): ResolvedDeckCard {
  return {
    oracleId: spec.oracleId,
    name: spec.name,
    quantity: 1,
    manaValue: spec.manaValue ?? 2,
    manaCost: spec.manaCost ?? "{1}{G}",
    colors: spec.colors ?? ["G"],
    colorIdentity: spec.colorIdentity ?? ["G", "W", "B"],
    producedMana: [],
    typeLine: spec.typeLine,
    oracleText: spec.oracleText,
    keywords: [],
    layout: "normal",
    power: spec.power ?? null,
    toughness: spec.toughness ?? null,
    loyalty: null,
    legalities: { commander: "legal" },
    faceData: [
      {
        name: spec.name,
        manaCost: spec.manaCost ?? "{1}{G}",
        typeLine: spec.typeLine,
        oracleText: spec.oracleText,
        colors: spec.colors ?? ["G"],
        power: spec.power ?? null,
        toughness: spec.toughness ?? null,
        loyalty: null,
      },
    ],
  };
}

function compileDeckFixture(specs: SyntheticSpec[]): {
  basic: BasicAnalysisHandoffV7;
  forgeCardsByOracle: Map<string, ForgeCardIR>;
} {
  const padQty = Math.max(0, 100 - specs.length);
  const allSpecs: Array<SyntheticSpec & { quantity?: number }> = [...specs];
  if (padQty > 0) {
    allSpecs.push({
      oracleId: "syn-basic-forest",
      name: "Forest",
      zone: "main",
      quantity: padQty,
      manaCost: null,
      manaValue: 0,
      typeLine: "Basic Land — Forest",
      colors: [],
      colorIdentity: ["G"],
      oracleText: "({T}: Add {G}.)",
      forgeScript: `
Name:Forest
ManaCost:no cost
Types:Basic Land Forest
`,
    });
  }
  const commanders = allSpecs
    .filter((s) => s.zone === "command")
    .map((s) => ({ ...buildSyntheticCard(s), quantity: s.quantity ?? 1 }));
  const mainboard = allSpecs
    .filter((s) => s.zone !== "command")
    .map((s) => ({ ...buildSyntheticCard(s), quantity: s.quantity ?? 1 }));

  const snapshot: ResolvedDeckSnapshot = {
    snapshotId: "snapshot:" + hash(allSpecs.map((s) => s.oracleId)),
    contentHash: hash(allSpecs.map((s) => s.oracleId).join(":")),
    name: "Synthetic Wave 2 Fixture",
    commanders: commanders.map((c) => ({ ...c, zone: "command" as const })),
    mainboard: mainboard.map((c) => ({ ...c, zone: "main" as const })),
    source: { kind: "text" },
    cardDataVersion: "2026-12-25",
    policyVersion: POLICY.version,
    dataVersions: { cardData: "2026-12-25", commanderPolicy: POLICY.version },
    createdAt: "2026-12-25T00:00:00Z",
  };
  const draft: ResolvedDeckDraft = {
    name: "Synthetic Wave 2 Fixture",
    commanders,
    mainboard,
    unresolvedCardNames: [],
    ambiguousCardNames: [],
    source: { kind: "text" },
  };
  const cardFacts = extractCardFactsV2(snapshot, "1.3.0");
  const intrinsicByOracle = new Map(collectIntrinsicFacts(cardFacts).map((f) => [f.oracleId, f]));

  const forgeCardsByOracle = new Map<string, ForgeCardIR>();
  const adaptedCards = allSpecs.map((spec) => {
    const ast = lexForgeCardScript(spec.forgeScript, `synthetic/${spec.oracleId}.txt`);
    const ir = compileForgeCardAstToIR({
      ast,
      oracleId: spec.oracleId,
      cardName: spec.name,
      layout: "normal",
      forgeCommitSha: "0".repeat(40),
      tokenMap: SYNTHETIC_TOKEN_MAP,
    });
    forgeCardsByOracle.set(spec.oracleId, ir);
    return adaptForgeCardIRToCapabilityCard({
      ir,
      facts: intrinsicByOracle.get(spec.oracleId)!,
      sourceId: "synthetic-test",
    }).card;
  });

  const basic = buildBasicAnalysisV2({
    draft,
    snapshot,
    commanderPolicy: POLICY,
    intrinsicCapabilities: {
      schemaVersion: "IntrinsicCapabilitySet@1",
      label: "Agent Fixture",
      executionKind: "codex-agent-fixture",
      semanticSnapshotId: "1".repeat(64),
      receiptHash: "2".repeat(64),
      executionProof: false,
      productionPublished: false,
      consumer: { id: "basic-analysis", version: "2" },
      cards: adaptedCards,
    },
    semanticDependenciesBySource: {},
    extractorVersion: "1.3.0",
    evaluatedAt: "2026-12-25T00:00:00Z",
  });

  return { basic, forgeCardsByOracle };
}

describe("Wave 2 — Native ForgeCardIR S-21 Synergy Engine & M3/LLM Helpers", () => {
  it("detects K:ETBReplacement + RemoveAnyCounter, ForgeTokenSpec sac/payoff, Count$Valid scaling, and GY zone-supply", () => {
    const { basic, forgeCardsByOracle } = compileDeckFixture([
      {
        oracleId: "syn-enigma",
        name: "Synthetic Enigma",
        zone: "command",
        manaCost: "{1}{W}{B}{G}",
        manaValue: 4,
        typeLine: "Legendary Creature — Nightmare",
        power: "3",
        toughness: "3",
        oracleText:
          "Each other creature you control enters with an additional vigilance counter on it.\n{3}, Remove three counters from among creatures you control: Mill three cards, then return a permanent card with mana value 3 or less from your graveyard to the battlefield.",
        forgeScript: `
Name:Synthetic Enigma
ManaCost:1 W B G
Types:Legendary Creature Nightmare
PT:3/3
K:ETBReplacement:Other:AddExtraCounter:Mandatory:Battlefield:Creature.Other+YouCtrl
SVar:AddExtraCounter:DB$ PutCounter | Defined$ ReplacedCard | CounterType$ VIGILANCE | CounterNum$ 1 | SpellDescription$ Each other creature you control enters with an additional vigilance counter on it.
A:AB$ Mill | Cost$ 3 RemoveAnyCounter<3/Any/Creature> | Defined$ You | NumCards$ 3 | SubAbility$ DBReturn | SpellDescription$ Mill three cards, then return a permanent card with mana value 3 or less from your graveyard to the battlefield.
SVar:DBReturn:DB$ ChangeZone | Origin$ Graveyard | Destination$ Battlefield | ChangeType$ Permanent.YouOwn+cmcLE3 | ChangeNum$ 1
`,
      },
      {
        oracleId: "syn-token-maker",
        name: "Synthetic Spore Tender",
        manaCost: "{2}{G}",
        manaValue: 3,
        typeLine: "Creature — Fungus",
        power: "2",
        toughness: "2",
        oracleText: "When Synthetic Spore Tender enters, create two 1/1 green Saproling creature tokens.",
        forgeScript: `
Name:Synthetic Spore Tender
ManaCost:2 G
Types:Creature Fungus
PT:2/2
T:Mode$ ChangesZone | Origin$ Any | Destination$ Battlefield | ValidCard$ Card.Self | Execute$ TrigTok | TriggerDescription$ When CARDNAME enters, create two 1/1 green Saproling creature tokens.
SVar:TrigTok:DB$ Token | TokenAmount$ 2 | TokenScript$ g_1_1_saproling | TokenOwner$ You
`,
      },
      {
        oracleId: "syn-sac-outlet",
        name: "Synthetic Carrion Maw",
        manaCost: "{B}",
        manaValue: 1,
        typeLine: "Creature — Zombie",
        power: "1",
        toughness: "1",
        oracleText: "Sacrifice a creature: Put a +1/+1 counter on Synthetic Carrion Maw.",
        forgeScript: `
Name:Synthetic Carrion Maw
ManaCost:B
Types:Creature Zombie
PT:1/1
A:AB$ PutCounter | Cost$ Sac<1/Creature> | Defined$ Self | CounterType$ P1P1 | CounterNum$ 1 | SpellDescription$ Put a +1/+1 counter on CARDNAME.
`,
      },
      {
        oracleId: "syn-counter-scaler",
        name: "Synthetic Grove Lord",
        manaCost: "{3}{G}",
        manaValue: 4,
        typeLine: "Creature — Elemental",
        power: "*",
        toughness: "*",
        oracleText: "Synthetic Grove Lord's power and toughness are each equal to the number of creatures you control.",
        forgeScript: `
Name:Synthetic Grove Lord
ManaCost:3 G
Types:Creature Elemental
PT:*/*
S:Mode$ Continuous | CharacteristicDefining$ True | SetPower$ X | SetToughness$ X | Description$ CARDNAME's power and toughness are each equal to the number of creatures you control.
SVar:X:Count$Valid Creature.YouCtrl
`,
      },
      {
        oracleId: "syn-dies-drain",
        name: "Synthetic Blood Seer",
        manaCost: "{1}{B}",
        manaValue: 2,
        typeLine: "Creature — Vampire",
        power: "1",
        toughness: "1",
        oracleText: "Whenever another creature you control dies, draw a card.",
        forgeScript: `
Name:Synthetic Blood Seer
ManaCost:1 B
Types:Creature Vampire
PT:1/1
T:Mode$ ChangesZone | Origin$ Battlefield | Destination$ Graveyard | ValidCard$ Creature.Other+YouCtrl | Execute$ TrigDraw | TriggerDescription$ Whenever another creature you control dies, draw a card.
SVar:TrigDraw:DB$ Draw | Defined$ You | NumCards$ 1
`,
      },
      {
        oracleId: "syn-self-mill",
        name: "Synthetic Wayfinder",
        manaCost: "{1}{G}",
        manaValue: 2,
        typeLine: "Creature — Satyr",
        power: "1",
        toughness: "1",
        oracleText: "When Synthetic Wayfinder enters, mill four cards.",
        forgeScript: `
Name:Synthetic Wayfinder
ManaCost:1 G
Types:Creature Satyr
PT:1/1
T:Mode$ ChangesZone | Origin$ Any | Destination$ Battlefield | ValidCard$ Card.Self | Execute$ TrigMill | TriggerDescription$ When CARDNAME enters, mill four cards.
SVar:TrigMill:DB$ Mill | Defined$ You | NumCards$ 4
`,
      },
      {
        oracleId: "syn-blink",
        name: "Synthetic Flicker Engine",
        manaCost: "{2}{W}",
        manaValue: 3,
        typeLine: "Artifact",
        oracleText: "{1}{W}, {T}: Exile target creature you control, then return that card to the battlefield under your control.",
        forgeScript: `
Name:Synthetic Flicker Engine
ManaCost:2 W
Types:Artifact
A:AB$ ChangeZone | Cost$ 1 W T | ValidTgts$ Creature.YouCtrl | Origin$ Battlefield | Destination$ Exile | SubAbility$ DBRet | SpellDescription$ Exile target creature you control, then return it to the battlefield.
SVar:DBRet:DB$ ChangeZone | Defined$ Targeted | Origin$ All | Destination$ Battlefield
`,
      },
    ]);

    const mechanisms = buildMechanismsV2(basic, { forgeCardsByOracle });
    const families = new Set(mechanisms.relations.map((r) => r.family));

    expect(families.has("counter-synergy")).toBe(true);
    expect(families.has("enter-trigger")).toBe(true);
    expect(families.has("token-to-sacrifice")).toBe(true);
    expect(families.has("token-to-payoff")).toBe(true);
    expect(families.has("count-support")).toBe(true);
    expect(families.has("dies-trigger")).toBe(true);
    expect(families.has("zone-supply")).toBe(true);
    expect(families.has("payment-support")).toBe(true);
    expect(families.has("flicker-etb-synergy")).toBe(true);

    // Specifically verify Synthetic Carrion Maw (+1/+1 counter producer) feeds Synthetic Enigma (RemoveAnyCounter<3/Any/Creature>)!
    expect(
      mechanisms.relations.some(
        (r) =>
          r.family === "counter-synergy" &&
          r.from.oracleId === "syn-sac-outlet" &&
          r.to.oracleId === "syn-enigma",
      ),
    ).toBe(true);

    // Verify Synthetic Wayfinder (mill) supplies Synthetic Enigma (recursion-reanimate)
    expect(
      mechanisms.relations.some(
        (r) =>
          r.family === "zone-supply" &&
          r.from.oracleId === "syn-self-mill" &&
          r.to.oracleId === "syn-enigma",
      ),
    ).toBe(true);
  });

  it("detects symmetric Stax activation locks and global GY exile anti-synergies without false-flagging hand abilities", () => {
    const { basic, forgeCardsByOracle } = compileDeckFixture([
      {
        oracleId: "syn-cmd",
        name: "Synthetic Grave Warden",
        zone: "command",
        manaCost: "{2}{W}{B}",
        manaValue: 4,
        typeLine: "Legendary Creature — Cleric",
        power: "3",
        toughness: "3",
        oracleText: "{2}: Return target creature card from your graveyard to the battlefield.",
        forgeScript: `
Name:Synthetic Grave Warden
ManaCost:2 W B
Types:Legendary Creature Cleric
PT:3/3
A:AB$ ChangeZone | Cost$ 2 | Origin$ Graveyard | Destination$ Battlefield | ValidTgts$ Creature.YouOwn | SpellDescription$ Return target creature card from your graveyard to the battlefield.
`,
      },
      {
        oracleId: "syn-null-rod",
        name: "Synthetic Null Lock",
        manaCost: "{2}",
        manaValue: 2,
        typeLine: "Artifact",
        oracleText: "Activated abilities of artifacts can't be activated.",
        forgeScript: `
Name:Synthetic Null Lock
ManaCost:2
Types:Artifact
S:Mode$ CantActivate | ValidCard$ Artifact | Description$ Activated abilities of artifacts can't be activated.
`,
      },
      {
        oracleId: "syn-rock",
        name: "Synthetic Relic",
        manaCost: "{2}",
        manaValue: 2,
        typeLine: "Artifact",
        oracleText: "{T}: Add {C}{C}.",
        forgeScript: `
Name:Synthetic Relic
ManaCost:2
Types:Artifact
A:AB$ Mana | Cost$ T | Produced$ C | Amount$ 2 | SpellDescription$ Add {C}{C}.
`,
      },
      {
        oracleId: "syn-rip",
        name: "Synthetic Rest Lock",
        manaCost: "{1}{W}",
        manaValue: 2,
        typeLine: "Enchantment",
        oracleText: "If a card or token would be put into a graveyard from anywhere, exile it instead.",
        forgeScript: `
Name:Synthetic Rest Lock
ManaCost:1 W
Types:Enchantment
R:Event$ Moved | ValidCard$ Card,Token | Destination$ Graveyard | ReplaceWith$ ExileInstead | Description$ If a card or token would be put into a graveyard from anywhere, exile it instead.
SVar:ExileInstead:DB$ ChangeZone | Defined$ ReplacedCard | Origin$ All | Destination$ Exile
`,
      },
    ]);

    const mechanisms = buildMechanismsV2(basic, { forgeCardsByOracle });
    expect(
      mechanisms.relations.some(
        (r) =>
          r.polarity === "anti-synergy" &&
          r.family === "stax-self-conflict" &&
          r.from.oracleId === "syn-null-rod" &&
          r.to.oracleId === "syn-rock",
      ),
    ).toBe(true);
    expect(
      mechanisms.relations.some(
        (r) =>
          r.polarity === "anti-synergy" &&
          r.family === "shared-graveyard-card" &&
          r.from.oracleId === "syn-rip" &&
          r.to.oracleId === "syn-cmd",
      ),
    ).toBe(true);
  });

  it("extracts native M3 access tutor cost/timing/entersTapped facts and unmapped Oracle hints", () => {
    const ast = lexForgeCardScript(
      `
Name:Synthetic Tutor Land
ManaCost:no cost
Types:Land
R:Event$ Moved | ValidCard$ Card.Self | Destination$ Battlefield | ReplaceWith$ LandTapped | Description$ CARDNAME enters tapped.
SVar:LandTapped:DB$ Tap | Defined$ Self | ETB$ True
A:AB$ ChangeZone | Cost$ 2 T Sac<1/CARDNAME> | Origin$ Library | Destination$ Hand | ChangeType$ Creature | ActivationPhases$ Main | SorcerySpeed$ True | SpellDescription$ Search your library for a creature card, put it into your hand, then shuffle.
`,
      "synthetic/tutor-land.txt",
    );
    const ir = compileForgeCardAstToIR({
      ast,
      oracleId: "syn-tutor-land",
      cardName: "Synthetic Tutor Land",
      layout: "normal",
      forgeCommitSha: "0".repeat(40),
    });

    const tutorFacts = extractForgeTutorCostAndTiming(ir);
    expect(tutorFacts).toHaveLength(1);
    expect(tutorFacts[0]).toMatchObject({
      oracleId: "syn-tutor-land",
      timing: "sorcery",
      entersTapped: true,
      activationManaValue: 2,
      activationManaStatus: "fixed",
      tapsSelf: true,
      sacrificesSelf: true,
      destination: "hand",
    });

    const unmappedAst = lexForgeCardScript(
      `
Name:Synthetic Niche Card
ManaCost:1 U
Types:Sorcery
A:SP$ SyntheticCustomRule | SpellDescription$ Target opponent faces a custom niche rule.
`,
      "synthetic/niche.txt",
    );
    const unmappedIr = compileForgeCardAstToIR({
      ast: unmappedAst,
      oracleId: "syn-niche",
      cardName: "Synthetic Niche Card",
      layout: "normal",
      forgeCommitSha: "0".repeat(40),
    });

    const { basic } = compileDeckFixture([
      {
        oracleId: "syn-cmd-simic",
        name: "Synthetic Sage",
        zone: "command",
        manaCost: "{1}{G}{U}",
        manaValue: 3,
        typeLine: "Legendary Creature — Elf Wizard",
        colors: ["G", "U"],
        colorIdentity: ["G", "U"],
        power: "2",
        toughness: "2",
        oracleText: "{T}: Draw a card.",
        forgeScript: `
Name:Synthetic Sage
ManaCost:1 G U
Types:Legendary Creature Elf Wizard
PT:2/2
A:AB$ Draw | Cost$ T | Defined$ You | NumCards$ 1 | SpellDescription$ Draw a card.
`,
      },
      {
        oracleId: "syn-niche",
        name: "Synthetic Niche Card",
        zone: "main",
        manaCost: "{1}{U}",
        manaValue: 2,
        typeLine: "Sorcery",
        colors: ["U"],
        colorIdentity: ["U"],
        oracleText: "Target opponent faces a custom niche rule.",
        forgeScript: `
Name:Synthetic Niche Card
ManaCost:1 U
Types:Sorcery
A:SP$ SyntheticCustomRule | SpellDescription$ Target opponent faces a custom niche rule.
`,
      },
    ]);
    const hints = collectForgeUnmappedOracleHints(
      basic.cardFacts,
      new Map([["syn-niche", unmappedIr]]),
    );
    const nicheHint = hints.find((h) => h.oracleId === "syn-niche");
    expect(nicheHint).toMatchObject({
      oracleId: "syn-niche",
      missingFromForgeCatalog: false,
      rawOracleText: "Target opponent faces a custom niche rule.",
    });
    expect(nicheHint!.unmappedAbilityCount).toBeGreaterThanOrEqual(1);
  });
});
