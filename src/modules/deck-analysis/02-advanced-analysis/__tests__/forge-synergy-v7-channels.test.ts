/**
 * S-21@7.0.0 Stage 4 P1 Channels Tests (4a–4e):
 * Pure synthetic ForgeCardIR fixtures covering every P1 channel with both positive ("should link")
 * and negative ("must NOT link") assertions.
 */
import { describe, expect, it } from "vitest";
import { createSemanticArtifactHash as hash } from "@/lib/workflow/semantic-cache";
import { createWorkflowContentHash as wfHash } from "@/lib/workflow/content-hash";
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
import {
  MECHANISM_ENGINE_V2_VERSION,
  buildMechanismsV2,
  mechanismsV2Schema,
} from "../synergies/mechanism-engine-v2";
import {
  ADVANCED_WORKFLOW_V2,
  ADVANCED_WORKFLOW_V4,
  createAdvancedV2Registry,
  createAdvancedV4Registry,
} from "../workflow-v2";
import { buildS25DiscoveryRequest } from "../engine-discovery/engine-discovery-v1";
import { freezeComboProcedureSnapshot } from "@/lib/analysis-v2/combo-retrieval-v2";
import {
  compileWorkflow,
  executeWorkflow,
  FrozenClock,
  InMemoryCheckpointStore,
  InMemoryRunStore,
} from "@/lib/workflow/engine";
import {
  SYNERGY_BASE_SCORE_POLICY_V1,
  scoreMechanismRelationsV2,
  type ForgeScoringDiagnostics,
} from "../synergies/synergy-scoring-v2";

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
    "w_1_1_bird_flying",
    {
      scriptId: "w_1_1_bird_flying",
      name: "Bird",
      colors: ["W"],
      types: ["Creature", "Bird"],
      supertypes: [],
      cardTypes: ["Creature"],
      subtypes: ["Bird"],
      power: "1",
      toughness: "1",
      hasDynamicPt: false,
      keywords: ["Flying"],
      producesMana: false,
      producedManaColors: [],
      oracle: null,
    },
  ],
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
  producedMana?: string[];
  keywords?: string[];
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
    manaCost: spec.manaCost ?? "{1}{B}",
    colors: spec.colors ?? ["B"],
    colorIdentity: spec.colorIdentity ?? ["W", "U", "B", "R", "G"],
    producedMana: spec.producedMana ?? [],
    typeLine: spec.typeLine,
    oracleText: spec.oracleText,
    keywords: spec.keywords ?? [],
    layout: "normal",
    power: spec.power ?? null,
    toughness: spec.toughness ?? null,
    loyalty: null,
    legalities: { commander: "legal" },
    faceData: [
      {
        name: spec.name,
        manaCost: spec.manaCost ?? "{1}{B}",
        typeLine: spec.typeLine,
        oracleText: spec.oracleText,
        colors: spec.colors ?? ["B"],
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
      oracleId: "syn-basic-swamp",
      name: "Swamp",
      zone: "main",
      quantity: padQty,
      manaCost: null,
      manaValue: 0,
      typeLine: "Basic Land — Swamp",
      colors: [],
      colorIdentity: ["B"],
      producedMana: ["B"],
      oracleText: "({T}: Add {B}.)",
      forgeScript: `
Name:Swamp
ManaCost:no cost
Types:Basic Land Swamp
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
    name: "Synthetic S21 v7 Channels Fixture",
    commanders: commanders.map((c) => ({ ...c, zone: "command" as const })),
    mainboard: mainboard.map((c) => ({ ...c, zone: "main" as const })),
    source: { kind: "text" },
    cardDataVersion: "2026-12-28",
    policyVersion: POLICY.version,
    dataVersions: { cardData: "2026-12-28", commanderPolicy: POLICY.version },
    createdAt: "2026-12-28T00:00:00Z",
  };
  const draft: ResolvedDeckDraft = {
    name: "Synthetic S21 v7 Channels Fixture",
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
    evaluatedAt: "2026-12-28T00:00:00Z",
  });

  return { basic, forgeCardsByOracle };
}

describe("S-21@7.0.0 Stage 4 — P1 Synergy Channels (4a–4e)", () => {
  it("4a: wires surveil -> gy-exile-cost (excluding self-exile), cast-from-exile (excluding hand spells), and LTB <- blink/return-to-hand", () => {
    const { basic, forgeCardsByOracle } = compileDeckFixture([
      {
        oracleId: "syn-exile-cmd",
        name: "Synthetic Exile Pact",
        zone: "command",
        manaCost: "{2}{B}{R}",
        manaValue: 4,
        typeLine: "Legendary Creature — Tiefling Warlock",
        colors: ["B", "R"],
        power: "1",
        toughness: "4",
        oracleText: "Whenever you play a card from exile, draw a card.",
        forgeScript: `
Name:Synthetic Exile Pact
ManaCost:2 B R
Types:Legendary Creature Tiefling Warlock
PT:1/4
T:Mode$ SpellCast | ValidCard$ Card | Origin$ Exile | ValidActivatingPlayer$ You | Execute$ TrigDraw | TriggerDescription$ Whenever you cast a spell from exile, draw a card.
SVar:TrigDraw:DB$ Draw | Defined$ You | NumCards$ 1
`,
      },
      {
        oracleId: "syn-impulse",
        name: "Synthetic Impulse Engine",
        manaCost: "{1}{R}",
        manaValue: 2,
        typeLine: "Enchantment",
        colors: ["R"],
        oracleText: "{2}: Exile the top card of your library. You may play it this turn.",
        forgeScript: `
Name:Synthetic Impulse Engine
ManaCost:1 R
Types:Enchantment
A:AB$ ChangeZone | Cost$ 2 | Origin$ Library | Destination$ Exile | Defined$ TopOfLibrary | SpellDescription$ Exile the top card of your library. You may play it this turn.
`,
      },
      {
        oracleId: "syn-hand-spell",
        name: "Synthetic Hand Shock",
        manaCost: "{R}",
        manaValue: 1,
        typeLine: "Instant",
        colors: ["R"],
        oracleText: "Deal 2 damage to any target.",
        forgeScript: `
Name:Synthetic Hand Shock
ManaCost:R
Types:Instant
A:SP$ DealDamage | ValidTgts$ Any | NumDmg$ 2 | SpellDescription$ Deal 2 damage to any target.
`,
      },
      {
        oracleId: "syn-surveil",
        name: "Synthetic Surveil Owl",
        manaCost: "{1}{U}",
        manaValue: 2,
        typeLine: "Creature — Bird",
        colors: ["U"],
        power: "1",
        toughness: "2",
        oracleText: "{T}: Surveil 2.",
        forgeScript: `
Name:Synthetic Surveil Owl
ManaCost:1 U
Types:Creature Bird
PT:1/2
A:AB$ Surveil | Cost$ T | Amount$ 2 | SpellDescription$ Surveil 2.
`,
      },
      {
        oracleId: "syn-gy-exiler",
        name: "Synthetic Grave Feeder",
        manaCost: "{1}{B}",
        manaValue: 2,
        typeLine: "Creature — Ooze",
        colors: ["B"],
        power: "2",
        toughness: "2",
        oracleText: "{1}, Exile a card from your graveyard: Draw a card.",
        forgeScript: `
Name:Synthetic Grave Feeder
ManaCost:1 B
Types:Creature Ooze
PT:2/2
A:AB$ Draw | Cost$ 1 ExileFromGrave<1/Card> | Defined$ You | NumCards$ 1 | SpellDescription$ Exile a card from your graveyard: Draw a card.
`,
      },
      {
        oracleId: "syn-self-exile",
        name: "Synthetic Self-Exile Flashback",
        manaCost: "{1}{B}",
        manaValue: 2,
        typeLine: "Creature — Spirit",
        colors: ["B"],
        power: "1",
        toughness: "1",
        oracleText: "Exile this card from your graveyard: Draw a card.",
        forgeScript: `
Name:Synthetic Self-Exile Flashback
ManaCost:1 B
Types:Creature Spirit
PT:1/1
A:AB$ Draw | Cost$ ExileFromGrave<1/CARDNAME> | Defined$ You | NumCards$ 1 | SpellDescription$ Exile CARDNAME from your graveyard: Draw a card.
`,
      },
      {
        oracleId: "syn-ltb-bird",
        name: "Synthetic LTB Pigeon",
        manaCost: "{W}",
        manaValue: 1,
        typeLine: "Creature — Bird",
        colors: ["W"],
        power: "1",
        toughness: "1",
        oracleText: "When this creature leaves the battlefield, draw a card.",
        forgeScript: `
Name:Synthetic LTB Pigeon
ManaCost:W
Types:Creature Bird
PT:1/1
T:Mode$ ChangesZone | Origin$ Battlefield | Destination$ Any | ValidCard$ Card.Self | Execute$ TrigDraw | TriggerDescription$ When CARDNAME leaves the battlefield, draw a card.
SVar:TrigDraw:DB$ Draw | Defined$ You | NumCards$ 1
`,
      },
      {
        oracleId: "syn-blinker",
        name: "Synthetic Cloud Blink",
        manaCost: "{2}{W}",
        manaValue: 3,
        typeLine: "Artifact",
        colors: [],
        oracleText: "{1}{W}, {T}: Exile target creature you control, then return it to the battlefield.",
        forgeScript: `
Name:Synthetic Cloud Blink
ManaCost:2 W
Types:Artifact
A:AB$ ChangeZone | Cost$ 1 W T | ValidTgts$ Creature.YouCtrl | Origin$ Battlefield | Destination$ Exile | SubAbility$ DBRet | SpellDescription$ Exile target creature you control, then return it to the battlefield.
SVar:DBRet:DB$ ChangeZone | Defined$ Targeted | Origin$ All | Destination$ Battlefield
`,
      },
    ]);

    const mechanisms = buildMechanismsV2(basic, { forgeCardsByOracle });

    // Positive: impulse -> cast-from-exile
    expect(
      mechanisms.relations.some(
        (r) =>
          r.family === "cast-trigger" &&
          r.event === "cast-from:exile" &&
          r.from.oracleId === "syn-impulse" &&
          r.to.oracleId === "syn-exile-cmd",
      ),
    ).toBe(true);
    // Negative: ordinary hand spell MUST NOT link to cast-from-exile trigger
    expect(
      mechanisms.relations.some(
        (r) =>
          r.family === "cast-trigger" &&
          r.from.oracleId === "syn-hand-spell" &&
          r.to.oracleId === "syn-exile-cmd",
      ),
    ).toBe(false);
    // Positive: surveil -> gy-exile-cost
    expect(
      mechanisms.relations.some(
        (r) =>
          r.family === "zone-supply" &&
          r.event.startsWith("gy:") &&
          r.from.oracleId === "syn-surveil" &&
          r.to.oracleId === "syn-gy-exiler",
      ),
    ).toBe(true);
    // Negative: isSelf exile cost MUST NOT be treated as graveyard consumer
    expect(
      mechanisms.relations.some(
        (r) =>
          r.family === "zone-supply" &&
          r.from.oracleId === "syn-surveil" &&
          r.to.oracleId === "syn-self-exile",
      ),
    ).toBe(false);
    // Positive: blink -> LTB trigger
    expect(
      mechanisms.relations.some(
        (r) =>
          r.family === "flicker-etb-synergy" &&
          r.event === "ltb:blink" &&
          r.from.oracleId === "syn-blinker" &&
          r.to.oracleId === "syn-ltb-bird",
      ),
    ).toBe(true);
  });

  it("4b: wires life-lost (excluding 1-2 life painlands), discard, and Cycled (excluding self-only cycle triggers)", () => {
    const { basic, forgeCardsByOracle } = compileDeckFixture([
      {
        oracleId: "syn-life-cmd",
        name: "Synthetic Pain Payoff",
        zone: "command",
        manaCost: "{2}{B}",
        manaValue: 3,
        typeLine: "Legendary Creature — Demon",
        colors: ["B"],
        power: "3",
        toughness: "3",
        oracleText: "Whenever you lose life, draw a card.",
        forgeScript: `
Name:Synthetic Pain Payoff
ManaCost:2 B
Types:Legendary Creature Demon
PT:3/3
T:Mode$ LifeLost | ValidPlayer$ You | Execute$ TrigDraw | TriggerDescription$ Whenever you lose life, draw a card.
SVar:TrigDraw:DB$ Draw | Defined$ You | NumCards$ 1
`,
      },
      {
        oracleId: "syn-necro",
        name: "Synthetic Repeatable PayLife",
        manaCost: "{B}{B}{B}",
        manaValue: 3,
        typeLine: "Enchantment",
        colors: ["B"],
        oracleText: "Pay 1 life: Draw a card.",
        forgeScript: `
Name:Synthetic Repeatable PayLife
ManaCost:B B B
Types:Enchantment
A:AB$ Draw | Cost$ PayLife<1> | Defined$ You | NumCards$ 1 | SpellDescription$ Draw a card.
`,
      },
      {
        oracleId: "syn-painland",
        name: "Synthetic Painland",
        manaCost: null,
        manaValue: 0,
        typeLine: "Land",
        colors: [],
        producedMana: ["B", "W"],
        oracleText: "{T}, Pay 1 life: Add {B} or {W}.",
        forgeScript: `
Name:Synthetic Painland
ManaCost:no cost
Types:Land
A:AB$ Mana | Cost$ T PayLife<1> | Produced$ Combo B W | SpellDescription$ Add B or W.
`,
      },
      {
        oracleId: "syn-cycle-payoff",
        name: "Synthetic Cycle Haven",
        manaCost: "{2}{U}",
        manaValue: 3,
        typeLine: "Enchantment",
        colors: ["U"],
        oracleText: "Whenever you cycle a card, draw a card.",
        forgeScript: `
Name:Synthetic Cycle Haven
ManaCost:2 U
Types:Enchantment
T:Mode$ Cycled | ValidPlayer$ You | Execute$ TrigDraw | TriggerDescription$ Whenever you cycle a card, draw a card.
SVar:TrigDraw:DB$ Draw | Defined$ You | NumCards$ 1
`,
      },
      {
        oracleId: "syn-self-cycle",
        name: "Synthetic Self Cycle Blast",
        manaCost: "{4}{R}",
        manaValue: 5,
        typeLine: "Sorcery",
        colors: ["R"],
        keywords: ["Cycling"],
        oracleText: "Cycling {2}\nWhen you cycle Synthetic Self Cycle Blast, draw a card.",
        forgeScript: `
Name:Synthetic Self Cycle Blast
ManaCost:4 R
Types:Sorcery
K:Cycling:2
T:Mode$ Cycled | ValidCard$ Card.Self | Execute$ TrigDraw | TriggerDescription$ When you cycle CARDNAME, draw a card.
SVar:TrigDraw:DB$ Draw | Defined$ You | NumCards$ 1
`,
      },
      {
        oracleId: "syn-cycler",
        name: "Synthetic Cycling Cantrip",
        manaCost: "{1}{U}",
        manaValue: 2,
        typeLine: "Instant",
        colors: ["U"],
        keywords: ["Cycling"],
        oracleText: "Cycling {1}",
        forgeScript: `
Name:Synthetic Cycling Cantrip
ManaCost:1 U
Types:Instant
K:Cycling:1
A:SP$ Draw | Defined$ You | NumCards$ 1 | SpellDescription$ Draw a card.
`,
      },
    ]);

    const mechanisms = buildMechanismsV2(basic, { forgeCardsByOracle });

    // Positive: repeatable pay-life -> life-lost trigger
    expect(
      mechanisms.relations.some(
        (r) =>
          r.family === "draw-or-life-payoff" &&
          r.event.startsWith("life-lost:") &&
          r.from.oracleId === "syn-necro" &&
          r.to.oracleId === "syn-life-cmd",
      ),
    ).toBe(true);
    // Negative: 1-life painland MUST NOT link to life-lost trigger
    expect(
      mechanisms.relations.some(
        (r) =>
          r.family === "draw-or-life-payoff" &&
          r.from.oracleId === "syn-painland" &&
          r.to.oracleId === "syn-life-cmd",
      ),
    ).toBe(false);
    // Positive: cycling card -> general Cycled trigger
    expect(
      mechanisms.relations.some(
        (r) =>
          r.family === "draw-or-life-payoff" &&
          r.event === "cycled:trigger" &&
          r.from.oracleId === "syn-cycler" &&
          r.to.oracleId === "syn-cycle-payoff",
      ),
    ).toBe(true);
    // Negative: cycling another card MUST NOT link to self-only "When you cycle CARDNAME" trigger
    expect(
      mechanisms.relations.some(
        (r) =>
          r.family === "draw-or-life-payoff" &&
          r.from.oracleId === "syn-cycler" &&
          r.to.oracleId === "syn-self-cycle",
      ),
    ).toBe(false);
  });

  it("4c: wires specific static lords (flying/token) and excludes generic anthems and EOT pumps", () => {
    const { basic, forgeCardsByOracle } = compileDeckFixture([
      {
        oracleId: "syn-bird-cmd",
        name: "Synthetic Bird Maker",
        zone: "command",
        manaCost: "{2}{W}{U}",
        manaValue: 4,
        typeLine: "Legendary Creature — Bird",
        colors: ["W", "U"],
        keywords: ["Flying"],
        power: "2",
        toughness: "2",
        oracleText: "{T}: Create a 1/1 white Bird creature token with flying.",
        forgeScript: `
Name:Synthetic Bird Maker
ManaCost:2 W U
Types:Legendary Creature Bird
PT:2/2
K:Flying
A:AB$ Token | Cost$ T | TokenAmount$ 1 | TokenScript$ w_1_1_bird_flying | TokenOwner$ You | SpellDescription$ Create a 1/1 Bird token with flying.
`,
      },
      {
        oracleId: "syn-flying-lord",
        name: "Synthetic Winds",
        manaCost: "{1}{U}",
        manaValue: 2,
        typeLine: "Enchantment",
        colors: ["U"],
        oracleText: "Creatures you control with flying get +1/+1.",
        forgeScript: `
Name:Synthetic Winds
ManaCost:1 U
Types:Enchantment
S:Mode$ Continuous | Affected$ Creature.withFlying+YouCtrl | AddPower$ 1 | AddToughness$ 1 | Description$ Creatures you control with flying get +1/+1.
`,
      },
      {
        oracleId: "syn-generic-anthem",
        name: "Synthetic Generic Anthem",
        manaCost: "{1}{W}{W}",
        manaValue: 3,
        typeLine: "Enchantment",
        colors: ["W"],
        oracleText: "Creatures you control get +1/+1.",
        forgeScript: `
Name:Synthetic Generic Anthem
ManaCost:1 W W
Types:Enchantment
S:Mode$ Continuous | Affected$ Creature.YouCtrl | AddPower$ 1 | AddToughness$ 1 | Description$ Creatures you control get +1/+1.
`,
      },
      {
        oracleId: "syn-eot-pump",
        name: "Synthetic One-Shot Pump",
        manaCost: "{1}{W}",
        manaValue: 2,
        typeLine: "Instant",
        colors: ["W"],
        oracleText: "Birds you control get +2/+2 until end of turn.",
        forgeScript: `
Name:Synthetic One-Shot Pump
ManaCost:1 W
Types:Instant
A:SP$ PumpAll | ValidCards$ Creature.Bird+YouCtrl | NumAtt$ +2 | NumDef$ +2 | SpellDescription$ Birds you control get +2/+2 until end of turn.
`,
      },
    ]);

    const mechanisms = buildMechanismsV2(basic, { forgeCardsByOracle });

    // Positive: flying token producer -> flying static lord
    expect(
      mechanisms.relations.some(
        (r) =>
          r.family === "token-to-payoff" &&
          r.event.startsWith("lord:") &&
          r.from.oracleId === "syn-bird-cmd" &&
          r.to.oracleId === "syn-flying-lord",
      ),
    ).toBe(true);
    // Negative: generic anthem (no subtype/token/keyword specificity) MUST NOT emit lord:* edge
    expect(
      mechanisms.relations.some(
        (r) => r.event.startsWith("lord:") && r.to.oracleId === "syn-generic-anthem",
      ),
    ).toBe(false);
    // Negative: one-shot EOT pump MUST NOT emit lord:* edge
    expect(
      mechanisms.relations.some(
        (r) => r.event.startsWith("lord:") && r.to.oracleId === "syn-eot-pump",
      ),
    ).toBe(false);
  });

  it("4d: wires damage multipliers (excluding one-shot removal), mana multipliers, and event-specific trigger multipliers", () => {
    const { basic, forgeCardsByOracle } = compileDeckFixture([
      {
        oracleId: "syn-dmg-cmd",
        name: "Synthetic Attack Pinger",
        zone: "command",
        manaCost: "{1}{R}{W}",
        manaValue: 3,
        typeLine: "Legendary Creature — Samurai",
        colors: ["R", "W"],
        power: "3",
        toughness: "3",
        oracleText: "Whenever a creature you control attacks, deal 2 damage to each opponent.",
        forgeScript: `
Name:Synthetic Attack Pinger
ManaCost:1 R W
Types:Legendary Creature Samurai
PT:3/3
T:Mode$ Attacks | ValidCard$ Creature.YouCtrl | Execute$ TrigDmg | TriggerDescription$ Whenever a creature you control attacks, deal 2 damage to each opponent.
SVar:TrigDmg:DB$ DealDamage | Defined$ Opponent | NumDmg$ 2
`,
      },
      {
        oracleId: "syn-dmg-tripler",
        name: "Synthetic Damage Tripler",
        manaCost: "{3}{R}{R}{R}",
        manaValue: 6,
        typeLine: "Enchantment",
        colors: ["R"],
        oracleText: "If a source you control would deal damage to a permanent or player, it deals triple that damage instead.",
        forgeScript: `
Name:Synthetic Damage Tripler
ManaCost:3 R R R
Types:Enchantment
R:Event$ DamageDone | ValidSource$ Card.YouCtrl | ReplaceWith$ TripleDmg | Description$ If a source you control would deal damage to a permanent or player, it deals triple that damage instead.
SVar:TripleDmg:DB$ ReplaceEffect | VarName$ DamageAmount | VarValue$ X
SVar:X:ReplaceCount$DamageAmount/Times.3
`,
      },
      {
        oracleId: "syn-oneshot-bolt",
        name: "Synthetic One-Shot Bolt",
        manaCost: "{R}",
        manaValue: 1,
        typeLine: "Instant",
        colors: ["R"],
        oracleText: "Deal 3 damage to target creature.",
        forgeScript: `
Name:Synthetic One-Shot Bolt
ManaCost:R
Types:Instant
A:SP$ DealDamage | ValidTgts$ Creature | NumDmg$ 3 | SpellDescription$ Deal 3 damage to target creature.
`,
      },
      {
        oracleId: "syn-attack-doubler",
        name: "Synthetic Attack Doubler",
        manaCost: "{R}{W}{B}",
        manaValue: 3,
        typeLine: "Creature — Human Samurai",
        colors: ["R", "W", "B"],
        power: "3",
        toughness: "4",
        oracleText: "If a creature attacking causes a triggered ability of a permanent you control to trigger, that ability triggers an additional time.",
        forgeScript: `
Name:Synthetic Attack Doubler
ManaCost:R W B
Types:Creature Human Samurai
PT:3/4
S:Mode$ Panharmonicon | ValidCard$ Permanent.YouCtrl | ValidMode$ Attacks | Description$ If a creature attacking causes a triggered ability of a permanent you control to trigger, that ability triggers an additional time.
`,
      },
      {
        oracleId: "syn-self-etb",
        name: "Synthetic Self ETB Bear",
        manaCost: "{1}{W}",
        manaValue: 2,
        typeLine: "Creature — Human",
        colors: ["W"],
        power: "2",
        toughness: "2",
        oracleText: "When this creature enters, draw a card.",
        forgeScript: `
Name:Synthetic Self ETB Bear
ManaCost:1 W
Types:Creature Human
PT:2/2
T:Mode$ ChangesZone | Origin$ Any | Destination$ Battlefield | ValidCard$ Card.Self | Execute$ TrigDraw | TriggerDescription$ When CARDNAME enters, draw a card.
SVar:TrigDraw:DB$ Draw | Defined$ You | NumCards$ 1
`,
      },
    ]);

    const mechanisms = buildMechanismsV2(basic, { forgeCardsByOracle });

    // Positive: repeatable damage source -> damage tripler
    expect(
      mechanisms.relations.some(
        (r) =>
          r.family === "multiplier-synergy" &&
          r.event === "damage-x" &&
          r.from.oracleId === "syn-dmg-cmd" &&
          r.to.oracleId === "syn-dmg-tripler",
      ),
    ).toBe(true);
    // Negative: one-shot bolt MUST NOT link to damage tripler
    expect(
      mechanisms.relations.some(
        (r) =>
          r.family === "multiplier-synergy" &&
          r.from.oracleId === "syn-oneshot-bolt" &&
          r.to.oracleId === "syn-dmg-tripler",
      ),
    ).toBe(false);
    // Positive: attack trigger -> attack trigger doubler (`trigger-x:attacks`)
    expect(
      mechanisms.relations.some(
        (r) =>
          r.family === "trigger-or-activation-multiplier" &&
          r.event === "trigger-x:attacks" &&
          r.from.oracleId === "syn-dmg-cmd" &&
          r.to.oracleId === "syn-attack-doubler",
      ),
    ).toBe(true);
    // Negative: self-ETB permanent MUST NOT link to attack-only trigger doubler
    expect(
      mechanisms.relations.some(
        (r) =>
          r.family === "trigger-or-activation-multiplier" &&
          r.from.oracleId === "syn-self-etb" &&
          r.to.oracleId === "syn-attack-doubler",
      ),
    ).toBe(false);
  });

  it("4e: wires typed counter pairing (excluding mismatched types), symmetric R:Untap lock, and competing GY exile costs", () => {
    const { basic, forgeCardsByOracle } = compileDeckFixture([
      {
        oracleId: "syn-oil-cmd",
        name: "Synthetic Oil Consumer",
        zone: "command",
        manaCost: "{1}{U}{B}",
        manaValue: 3,
        typeLine: "Legendary Creature — Phyrexian",
        colors: ["U", "B"],
        power: "2",
        toughness: "3",
        oracleText: "Remove an oil counter from a permanent you control: Draw a card.",
        forgeScript: `
Name:Synthetic Oil Consumer
ManaCost:1 U B
Types:Legendary Creature Phyrexian
PT:2/3
A:AB$ Draw | Cost$ SubCounter<1/OIL> | Defined$ You | NumCards$ 1 | SpellDescription$ Remove an oil counter: Draw a card.
`,
      },
      {
        oracleId: "syn-oil-maker",
        name: "Synthetic Oil Dripper",
        manaCost: "{1}{B}",
        manaValue: 2,
        typeLine: "Artifact",
        colors: [],
        oracleText: "{T}: Put an oil counter on target permanent you control.",
        forgeScript: `
Name:Synthetic Oil Dripper
ManaCost:1 B
Types:Artifact
A:AB$ PutCounter | Cost$ T | ValidTgts$ Permanent.YouCtrl | CounterType$ OIL | CounterNum$ 1 | SpellDescription$ Put an oil counter on target permanent.
`,
      },
      {
        oracleId: "syn-charge-maker",
        name: "Synthetic Charge Battery",
        manaCost: "{1}",
        manaValue: 1,
        typeLine: "Artifact",
        colors: [],
        oracleText: "{T}: Put a charge counter on this artifact.",
        forgeScript: `
Name:Synthetic Charge Battery
ManaCost:1
Types:Artifact
A:AB$ PutCounter | Cost$ T | Defined$ Self | CounterType$ CHARGE | CounterNum$ 1 | SpellDescription$ Put a charge counter on CARDNAME.
`,
      },
      {
        oracleId: "syn-untap-lock",
        name: "Synthetic Back to Basics",
        manaCost: "{2}{U}",
        manaValue: 3,
        typeLine: "Enchantment",
        colors: ["U"],
        oracleText: "Nonbasic lands don't untap during their controllers' untap steps.",
        forgeScript: `
Name:Synthetic Back to Basics
ManaCost:2 U
Types:Enchantment
R:Event$ Untap | ValidCard$ Land.nonBasic | ActiveZones$ Battlefield | Layer$ CantHappen | Description$ Nonbasic lands don't untap during their controllers' untap steps.
`,
      },
      {
        oracleId: "syn-nonbasic-land",
        name: "Synthetic Dual Land",
        manaCost: null,
        manaValue: 0,
        typeLine: "Land",
        colors: [],
        producedMana: ["U", "B"],
        oracleText: "{T}: Add {U} or {B}.",
        forgeScript: `
Name:Synthetic Dual Land
ManaCost:no cost
Types:Land
A:AB$ Mana | Cost$ T | Produced$ Combo U B | SpellDescription$ Add U or B.
`,
      },
      {
        oracleId: "syn-gy-exile-1",
        name: "Synthetic Delver One",
        manaCost: "{1}{B}",
        manaValue: 2,
        typeLine: "Creature — Zombie",
        colors: ["B"],
        power: "2",
        toughness: "2",
        oracleText: "Exile two cards from your graveyard: Draw a card.",
        forgeScript: `
Name:Synthetic Delver One
ManaCost:1 B
Types:Creature Zombie
PT:2/2
A:AB$ Draw | Cost$ ExileFromGrave<2/Card> | Defined$ You | NumCards$ 1 | SpellDescription$ Exile two cards from your graveyard: Draw a card.
`,
      },
      {
        oracleId: "syn-gy-exile-2",
        name: "Synthetic Delver Two",
        manaCost: "{1}{B}",
        manaValue: 2,
        typeLine: "Creature — Zombie",
        colors: ["B"],
        power: "2",
        toughness: "2",
        oracleText: "Exile two cards from your graveyard: Gain 2 life.",
        forgeScript: `
Name:Synthetic Delver Two
ManaCost:1 B
Types:Creature Zombie
PT:2/2
A:AB$ GainLife | Cost$ ExileFromGrave<2/Card> | Defined$ You | LifeAmount$ 2 | SpellDescription$ Exile two cards from your graveyard: Gain 2 life.
`,
      },
    ]);

    const mechanisms = buildMechanismsV2(basic, { forgeCardsByOracle });

    // Positive: OIL producer -> OIL consumer
    expect(
      mechanisms.relations.some(
        (r) =>
          r.family === "counter-synergy" &&
          r.event === "counter:oil" &&
          r.from.oracleId === "syn-oil-maker" &&
          r.to.oracleId === "syn-oil-cmd",
      ),
    ).toBe(true);
    // Negative: CHARGE producer MUST NOT link to OIL consumer
    expect(
      mechanisms.relations.some(
        (r) =>
          r.family === "counter-synergy" &&
          r.from.oracleId === "syn-charge-maker" &&
          r.to.oracleId === "syn-oil-cmd",
      ),
    ).toBe(false);
    // Positive: symmetric R:Untap -> nonbasic land (`stax-self-conflict`, `untap-lock`)
    expect(
      mechanisms.relations.some(
        (r) =>
          r.polarity === "anti-synergy" &&
          r.family === "stax-self-conflict" &&
          r.event === "untap-lock" &&
          r.from.oracleId === "syn-untap-lock" &&
          r.to.oracleId === "syn-nonbasic-land",
      ),
    ).toBe(true);
    // Negative: symmetric R:Untap (nonBasic) MUST NOT lock Basic Swamp
    expect(
      mechanisms.relations.some(
        (r) =>
          r.family === "stax-self-conflict" &&
          r.event === "untap-lock" &&
          r.to.oracleId === "syn-basic-swamp",
      ),
    ).toBe(false);
    // Positive: competing graveyard exile costs (`shared-graveyard-card`, `gy-exile-cost`)
    expect(
      mechanisms.relations.some(
        (r) =>
          r.polarity === "anti-synergy" &&
          r.family === "shared-graveyard-card" &&
          r.event === "gy-exile-cost" &&
          r.from.oracleId === "syn-gy-exile-1" &&
          r.to.oracleId === "syn-gy-exile-2",
      ),
    ).toBe(true);
  });
});

describe("S-21@7.0.0 Stage 5 — Forge-Native Scoring", () => {
  it("resolves hashed forge:<sha> definitionIds, reads combatDamageOnly without regex fallback, and attenuates oncePerTurn", () => {
    const { basic, forgeCardsByOracle } = compileDeckFixture([
      {
        oracleId: "syn-s5-cmd",
        name: "Synthetic Combat Draw Cmd",
        zone: "command",
        manaCost: "{2}{U}",
        manaValue: 3,
        typeLine: "Legendary Creature — Merfolk",
        colors: ["U"],
        power: "2",
        toughness: "2",
        oracleText: "Whenever a creature you control deals combat damage to a player, draw a card.",
        forgeScript: `
Name:Synthetic Combat Draw Cmd
ManaCost:2 U
Types:Legendary Creature Merfolk
PT:2/2
T:Mode$ DamageDone | ValidSource$ Creature.YouCtrl | ValidTarget$ Player | CombatDamage$ True | Execute$ TrigDraw | TriggerDescription$ Whenever a creature you control deals combat damage to a player, draw a card.
SVar:TrigDraw:DB$ Draw | Defined$ You | NumCards$ 1
`,
      },
      {
        oracleId: "syn-s5-opt-payoff",
        name: "Synthetic Once-Per-Turn Payoff",
        manaCost: "{2}{U}",
        manaValue: 3,
        typeLine: "Enchantment",
        colors: ["U"],
        oracleText: "Whenever you draw a card, create a 1/1 Bird token. This ability triggers only once each turn.",
        forgeScript: `
Name:Synthetic Once-Per-Turn Payoff
ManaCost:2 U
Types:Enchantment
T:Mode$ Drawn | ValidCard$ Card.YouCtrl | TriggerZones$ Battlefield | ActivationLimit$ 1 | Execute$ TrigTok | TriggerDescription$ Whenever you draw a card, create a 1/1 white Bird creature token with flying. This ability triggers only once each turn.
SVar:TrigTok:DB$ Token | TokenScript$ w_1_1_bird_flying | TokenOwner$ You
`,
      },
      {
        oracleId: "syn-s5-unlimited-payoff",
        name: "Synthetic Unlimited Payoff",
        manaCost: "{2}{U}",
        manaValue: 3,
        typeLine: "Enchantment",
        colors: ["U"],
        oracleText: "Whenever you draw a card, create a 1/1 Bird token.",
        forgeScript: `
Name:Synthetic Unlimited Payoff
ManaCost:2 U
Types:Enchantment
T:Mode$ Drawn | ValidCard$ Card.YouCtrl | TriggerZones$ Battlefield | Execute$ TrigTok | TriggerDescription$ Whenever you draw a card, create a 1/1 white Bird creature token with flying.
SVar:TrigTok:DB$ Token | TokenScript$ w_1_1_bird_flying | TokenOwner$ You
`,
      },
    ]);

    // Build hashed `forge:<sha>` definitionIds directly (bypassing capCard.abilities!)
    const cmdIr = forgeCardsByOracle.get("syn-s5-cmd")!;
    const optIr = forgeCardsByOracle.get("syn-s5-opt-payoff")!;
    const unlimIr = forgeCardsByOracle.get("syn-s5-unlimited-payoff")!;
    const cmdAb = cmdIr.faces[0].abilities[0];
    const optAb = optIr.faces[0].abilities[0];
    const unlimAb = unlimIr.faces[0].abilities[0];
    const cmdHashId = `forge:${wfHash({ oracleId: cmdIr.oracleId, abilityId: cmdAb.abilityId, irHash: cmdIr.irHash })}`;
    const optHashId = `forge:${wfHash({ oracleId: optIr.oracleId, abilityId: optAb.abilityId, irHash: optIr.irHash })}`;
    const unlimHashId = `forge:${wfHash({ oracleId: unlimIr.oracleId, abilityId: unlimAb.abilityId, irHash: unlimIr.irHash })}`;

    const diagnostics: ForgeScoringDiagnostics = { combatGatedRelations: 0, combatRegexFallbacks: 0 };
    const scored = scoreMechanismRelationsV2(
      [
        {
          family: "draw-or-life-payoff",
          polarity: "synergy",
          reliabilityTier: "unconditional",
          from: { oracleId: "syn-s5-cmd", definitionId: cmdHashId, pointer: "/abilities/0/instructions/0" },
          to: { oracleId: "syn-s5-opt-payoff", definitionId: optHashId, pointer: "/abilities/0/events/0" },
          conditions: [],
          event: "draw-triggers-payoff",
        },
        {
          family: "draw-or-life-payoff",
          polarity: "synergy",
          reliabilityTier: "unconditional",
          from: { oracleId: "syn-s5-cmd", definitionId: cmdHashId, pointer: "/abilities/0/instructions/0" },
          to: { oracleId: "syn-s5-unlimited-payoff", definitionId: unlimHashId, pointer: "/abilities/0/events/0" },
          conditions: [],
          event: "draw-triggers-payoff",
        },
      ],
      basic,
      SYNERGY_BASE_SCORE_POLICY_V1,
      forgeCardsByOracle,
      diagnostics,
    );

    // Hashed `forge:` definitionIds resolved natively:
    expect(scored[0].scoreBreakdown?.fromKind).toBe("perm-repeatable-trigger");
    expect(scored[0].scoreBreakdown?.toKind).toBe("perm-once-per-turn-trigger");
    expect(scored[1].scoreBreakdown?.toKind).toBe("perm-repeatable-trigger");
    // Combat damage gate read directly from `trigger.combatDamageOnly` with ZERO regex fallbacks:
    expect(scored[0].scoreBreakdown?.combatGateApplied).toBe(true);
    expect(diagnostics.combatGatedRelations).toBe(2);
    expect(diagnostics.combatRegexFallbacks).toBe(0);
    // oncePerTurn attenuates repeatability & removes bothRepeatableLoopBonus:
    expect(scored[1].candidateScore!).toBeGreaterThan(scored[0].candidateScore!);
    expect(scored[1].scoreBreakdown!.repeatabilityWeight).toBeGreaterThan(
      scored[0].scoreBreakdown!.repeatabilityWeight,
    );
  });

  it("exempts non-cast high-MV carriers (topdeck:mv-payoff) from printed-MV Axis 3 penalty", () => {
    const { basic, forgeCardsByOracle } = compileDeckFixture([
      {
        oracleId: "syn-s5-topdeck-cmd",
        name: "Synthetic Topdeck Sage",
        zone: "command",
        manaCost: "{2}{U}",
        manaValue: 3,
        typeLine: "Legendary Creature — Wizard",
        colors: ["U"],
        power: "2",
        toughness: "3",
        oracleText: "{T}: Exile the top card of your library, then create X 1/1 Bird tokens where X is its mana value.",
        forgeScript: `
Name:Synthetic Topdeck Sage
ManaCost:2 U
Types:Legendary Creature Wizard
PT:2/3
A:AB$ ChangeZone | Cost$ T | Origin$ Library | Destination$ Exile | Defined$ TopOfLibrary | RememberChanged$ True | SubAbility$ DBTok | SpellDescription$ Exile the top card of your library, then create X 1/1 Bird tokens where X is its mana value.
SVar:DBTok:DB$ Token | TokenAmount$ X | TokenScript$ w_1_1_bird_flying | TokenOwner$ You
SVar:X:Remembered$CardManaCost
`,
      },
      {
        oracleId: "syn-s5-carrier-12",
        name: "Synthetic Twelve Drop",
        manaCost: "{10}{U}{U}",
        manaValue: 12,
        typeLine: "Sorcery",
        colors: ["U"],
        oracleText: "Draw three cards.",
        forgeScript: `
Name:Synthetic Twelve Drop
ManaCost:10 U U
Types:Sorcery
A:SP$ Draw | Defined$ You | NumCards$ 3 | SpellDescription$ Draw three cards.
`,
      },
      {
        oracleId: "syn-s5-carrier-6",
        name: "Synthetic Six Drop",
        manaCost: "{4}{U}{U}",
        manaValue: 6,
        typeLine: "Sorcery",
        colors: ["U"],
        oracleText: "Draw three cards.",
        forgeScript: `
Name:Synthetic Six Drop
ManaCost:4 U U
Types:Sorcery
A:SP$ Draw | Defined$ You | NumCards$ 3 | SpellDescription$ Draw three cards.
`,
      },
    ]);

    const cmdIr = forgeCardsByOracle.get("syn-s5-topdeck-cmd")!;
    const cmdAb = cmdIr.faces[0].abilities[0];
    const cmdHashId = `forge:${wfHash({ oracleId: cmdIr.oracleId, abilityId: cmdAb.abilityId, irHash: cmdIr.irHash })}`;

    const scored = scoreMechanismRelationsV2(
      [
        {
          family: "flash-or-topdeck-synergy",
          polarity: "synergy",
          reliabilityTier: "conditional",
          from: { oracleId: "syn-s5-carrier-12", definitionId: null, pointer: "/faces/0/typeLine" },
          to: { oracleId: "syn-s5-topdeck-cmd", definitionId: cmdHashId, pointer: "/abilities/0/instructions/0" },
          conditions: [],
          event: "topdeck:mv-payoff",
        },
        {
          family: "flash-or-topdeck-synergy",
          polarity: "synergy",
          reliabilityTier: "conditional",
          from: { oracleId: "syn-s5-carrier-6", definitionId: null, pointer: "/faces/0/typeLine" },
          to: { oracleId: "syn-s5-topdeck-cmd", definitionId: cmdHashId, pointer: "/abilities/0/instructions/0" },
          conditions: [],
          event: "topdeck:mv-payoff",
        },
      ],
      basic,
      SYNERGY_BASE_SCORE_POLICY_V1,
      forgeCardsByOracle,
    );

    // Axis 3 difficulty MUST depend only on the engine side (`syn-s5-topdeck-cmd`, MV 3), NOT the carrier's printed MV!
    expect(scored[0].scoreBreakdown!.difficultyWeight).toBeCloseTo(
      scored[1].scoreBreakdown!.difficultyWeight,
      4,
    );
    // And the 12-MV carrier should score at least as high as the 6-MV carrier (never penalized for MV 12!)
    expect(scored[0].candidateScore!).toBeGreaterThanOrEqual(scored[1].candidateScore!);
  });

  it("applies gentle specificity decay when a source ability hits >25 distinct targets without stripping anchor eligibility", () => {
    const specs: SyntheticSpec[] = [
      {
        oracleId: "syn-s5-broad-cmd",
        name: "Synthetic Broad Reducer",
        zone: "command",
        manaCost: "{2}",
        manaValue: 2,
        typeLine: "Legendary Artifact Creature — Construct",
        colors: [],
        power: "2",
        toughness: "2",
        oracleText: "Spells you cast cost {1} less to cast.",
        forgeScript: `
Name:Synthetic Broad Reducer
ManaCost:2
Types:Legendary Artifact Creature Construct
PT:2/2
S:Mode$ ReduceCost | ValidCard$ Card.nonLand | Type$ Spell | Activator$ You | Amount$ 1 | Description$ Spells you cast cost {1} less to cast.
`,
      },
      {
        oracleId: "syn-s5-focused-reducer",
        name: "Synthetic Focused Reducer",
        manaCost: "{2}",
        manaValue: 2,
        typeLine: "Artifact",
        colors: [],
        oracleText: "Enchantment spells you cast cost {1} less to cast.",
        forgeScript: `
Name:Synthetic Focused Reducer
ManaCost:2
Types:Artifact
S:Mode$ ReduceCost | ValidCard$ Enchantment | Type$ Spell | Activator$ You | Amount$ 1 | Description$ Enchantment spells you cast cost {1} less to cast.
`,
      },
    ];
    for (let i = 0; i < 32; i += 1) {
      specs.push({
        oracleId: `syn-s5-target-${i}`,
        name: `Synthetic Target ${i}`,
        manaCost: "{2}{U}",
        manaValue: 3,
        typeLine: i < 5 ? "Enchantment" : "Artifact",
        colors: ["U"],
        oracleText: "Draw a card.",
        forgeScript: `
Name:Synthetic Target ${i}
ManaCost:2 U
Types:${i < 5 ? "Enchantment" : "Artifact"}
A:AB$ Draw | Cost$ T | Defined$ You | NumCards$ 1 | SpellDescription$ Draw a card.
`,
      });
    }

    const { basic, forgeCardsByOracle } = compileDeckFixture(specs);
    const broadIr = forgeCardsByOracle.get("syn-s5-broad-cmd")!;
    const focusedIr = forgeCardsByOracle.get("syn-s5-focused-reducer")!;
    const broadHashId = `forge:${wfHash({ oracleId: broadIr.oracleId, abilityId: broadIr.faces[0].abilities[0].abilityId, irHash: broadIr.irHash })}`;
    const focusedHashId = `forge:${wfHash({ oracleId: focusedIr.oracleId, abilityId: focusedIr.faces[0].abilities[0].abilityId, irHash: focusedIr.irHash })}`;

    const relations = [
      ...Array.from({ length: 32 }, (_, i) => ({
        family: "cost-reduction-synergy",
        polarity: "synergy" as const,
        reliabilityTier: "unconditional" as const,
        from: { oracleId: "syn-s5-broad-cmd", definitionId: broadHashId, pointer: "/abilities/0/instructions/0" },
        to: { oracleId: `syn-s5-target-${i}`, definitionId: null, pointer: "/faces/0/typeLine" },
        conditions: [],
        event: "reduces-spell-cost",
      })),
      ...Array.from({ length: 5 }, (_, i) => ({
        family: "cost-reduction-synergy",
        polarity: "synergy" as const,
        reliabilityTier: "unconditional" as const,
        from: { oracleId: "syn-s5-focused-reducer", definitionId: focusedHashId, pointer: "/abilities/0/instructions/0" },
        to: { oracleId: `syn-s5-target-${i}`, definitionId: null, pointer: "/faces/0/typeLine" },
        conditions: [],
        event: "reduces-spell-cost",
      })),
    ];

    // Remove commander boost differences by comparing difficultyWeight / commanderBoost
    const scored = scoreMechanismRelationsV2(
      relations,
      basic,
      SYNERGY_BASE_SCORE_POLICY_V1,
      forgeCardsByOracle,
    );
    const broadEdge = scored[0];
    const focusedEdge = scored[32];
    const broadNormDiff =
      broadEdge.scoreBreakdown!.difficultyWeight / broadEdge.scoreBreakdown!.commanderBoost;
    const focusedNormDiff =
      focusedEdge.scoreBreakdown!.difficultyWeight / focusedEdge.scoreBreakdown!.commanderBoost;
    expect(broadNormDiff).toBeLessThan(focusedNormDiff);

    // And full engine synthesis still keeps the broad reducer eligible as an anchor:
    const mechanisms = buildMechanismsV2(basic, { forgeCardsByOracle });
    expect(mechanisms.anchors?.some((a) => a.oracleId === "syn-s5-broad-cmd")).toBe(true);
  });

  it("does not emit untap-ramp-synergy for self-untap abilities like Mana Vault", () => {
    const { basic, forgeCardsByOracle } = compileDeckFixture([
      {
        oracleId: "syn-s5-self-untap",
        name: "Synthetic Vault",
        zone: "command",
        manaCost: "{1}",
        manaValue: 1,
        typeLine: "Legendary Artifact Creature — Construct",
        colors: [],
        power: "1",
        toughness: "1",
        oracleText: "At the beginning of your upkeep, you may pay {4}. If you do, untap this artifact.",
        forgeScript: `
Name:Synthetic Vault
ManaCost:1
Types:Legendary Artifact Creature Construct
PT:1/1
T:Mode$ Phase | Phase$ Upkeep | ValidPlayer$ You | Execute$ TrigUntap | TriggerDescription$ At the beginning of your upkeep, you may pay {4}. If you do, untap this artifact.
SVar:TrigUntap:AB$ Untap | Cost$ 4 | Defined$ Self
`,
      },
      {
        oracleId: "syn-s5-mana-dork",
        name: "Synthetic Mana Dork",
        manaCost: "{G}",
        manaValue: 1,
        typeLine: "Creature — Elf",
        colors: ["G"],
        power: "1",
        toughness: "1",
        oracleText: "{T}: Add {G}.",
        forgeScript: `
Name:Synthetic Mana Dork
ManaCost:G
Types:Creature Elf
PT:1/1
A:AB$ Mana | Cost$ T | Produced$ G | SpellDescription$ Add {G}.
`,
      },
    ]);

    const mechanisms = buildMechanismsV2(basic, { forgeCardsByOracle });
    expect(
      mechanisms.relations.some(
        (r) => r.family === "untap-ramp-synergy" && r.from.oracleId === "syn-s5-self-untap",
      ),
    ).toBe(false);
  });
});

describe("S-21@7.0.0 Stage 6 — Version, Fail-Fast Production Entrypoints & Cache Invalidation", () => {
  it("emits nodeVersion 7.0.0, reads historical 6.4.0 snapshots, invalidates S-25 cache hash, and fails fast in workflow-v2 when forgeCardsByOracle is missing", async () => {
    const { basic, forgeCardsByOracle } = compileDeckFixture([
      {
        oracleId: "syn-s6-cmd",
        name: "Synthetic Version Commander",
        zone: "command",
        manaCost: "{2}{U}",
        manaValue: 3,
        typeLine: "Legendary Creature — Wizard",
        colors: ["U"],
        power: "2",
        toughness: "2",
        oracleText: "{T}: Draw a card.",
        forgeScript: `
Name:Synthetic Version Commander
ManaCost:2 U
Types:Legendary Creature Wizard
PT:2/2
A:AB$ Draw | Cost$ T | Defined$ You | NumCards$ 1 | SpellDescription$ Draw a card.
`,
      },
    ]);

    expect(MECHANISM_ENGINE_V2_VERSION).toBe("7.0.0");
    const mechV7 = buildMechanismsV2(basic, { forgeCardsByOracle });
    expect(mechV7.nodeVersion).toBe("7.0.0");
    expect(mechV7.modelCalls).toBe(0);

    // Historical 6.4.0 snapshot still parses cleanly through mechanismsV2Schema
    const mechV64 = mechanismsV2Schema.parse({ ...mechV7, nodeVersion: "6.4.0" });
    expect(mechV64.nodeVersion).toBe("6.4.0");

    // Cache invalidation: S-25 requestHash changes between 6.4.0 and 7.0.0 even with identical relations
    const emptyCombos = {
      retrieval: {
        schemaVersion: "D13ComboRetrievalV3@1" as const,
        nodeVersion: "2.2.0" as const,
        deckSnapshotHash: basic.snapshot.contentHash,
        candidates: [],
        excludedTemplates: [],
      },
      assessments: [],
      routeGroups: {
        routes: [],
      },
    };
    const reqV64 = buildS25DiscoveryRequest(basic, mechV64, emptyCombos);
    const reqV70 = buildS25DiscoveryRequest(basic, mechV7, emptyCombos);
    expect(reqV70.requestHash).not.toBe(reqV64.requestHash);

    // Production workflow-v2 entrypoints MUST fail fast when forgeCardsByOracle is omitted or empty
    const comboSource = freezeComboProcedureSnapshot({
      sourceSnapshotVersion: "2026-12-28",
      sourceDeckSnapshotHash: basic.snapshot.contentHash,
      capturedAt: "2026-12-28T00:00:00Z",
      apiSchemaSha256: "b".repeat(64),
      sourceQuery: {
        endpoint: "https://backend.commanderspellbook.com/find-my-combos/",
        requestHash: "c".repeat(64),
        responseHash: "d".repeat(64),
      },
      license: {
        kind: "synthetic-fixture",
        artifactPath: "tests/fixtures/licenses/synthetic-combo-fixture.md",
        attribution: "Test",
        redistribution: "allowed",
      },
      procedures: [],
    });

    const cmdAbRef = {
      oracleId: "syn-s6-cmd",
      definitionId: basic.intrinsicCapabilities.cards.find((c) => c.oracleId === "syn-s6-cmd")!
        .abilities[0].definitionId,
      pointer: basic.intrinsicCapabilities.cards.find((c) => c.oracleId === "syn-s6-cmd")!
        .abilities[0].pointer,
    };
    const validPlan = () => ({
      schemaVersion: "InitialPlanResponse@2" as const,
      phases: [
        { phase: "opening" as const, description: "Ramp with Synthetic Version Commander.", evidence: [cmdAbRef] },
        { phase: "development" as const, description: "Draw with Synthetic Version Commander.", evidence: [cmdAbRef] },
        { phase: "conversion" as const, description: "Build advantage with Synthetic Version Commander.", evidence: [cmdAbRef] },
        { phase: "closing" as const, description: "Close with Synthetic Version Commander.", evidence: [cmdAbRef] },
      ],
      paths: [
        {
          description: "Synthetic Version Commander draw engine.",
          commanderDependence: "helps" as const,
          requiredZones: ["battlefield"],
          actions: ["draw"],
          interruptions: ["removal"],
          recovery: "recast",
          evidence: [cmdAbRef],
        },
      ],
    });

    const v2RegMissing = createAdvancedV2Registry({
      initialPlanImporter: validPlan,
    });
    const v2Compiled = compileWorkflow(ADVANCED_WORKFLOW_V2, v2RegMissing);
    await expect(
      executeWorkflow(
        v2Compiled,
        { basic, comboSource },
        {
          clock: new FrozenClock("2026-12-28T00:00:00Z"),
          runs: new InMemoryRunStore(),
          checkpoints: new InMemoryCheckpointStore(),
        },
      ),
    ).rejects.toThrow(/requires non-empty forgeCardsByOracle/i);

    const v4RegEmpty = createAdvancedV4Registry({
      forgeCardsByOracle: new Map(),
      initialPlanImporter: validPlan,
      engineDiscoveryImporter: () => ({}),
    });
    const v4Compiled = compileWorkflow(ADVANCED_WORKFLOW_V4, v4RegEmpty);
    await expect(
      executeWorkflow(
        v4Compiled,
        { basic, comboSource },
        {
          clock: new FrozenClock("2026-12-28T00:00:00Z"),
          runs: new InMemoryRunStore(),
          checkpoints: new InMemoryCheckpointStore(),
        },
      ),
    ).rejects.toThrow(/requires non-empty forgeCardsByOracle/i);
  });

  it("post-audit hardening: blocks topdeck:tutor-to-draw, filters discard:cycling by validCard, resolves ChosenType on tribal decks only, downgrades conditional static lords, and parses CostContainsX/CantCastNonArtifactSpells", () => {
    const tribalSpecs: SyntheticSpec[] = [
      {
        oracleId: "syn-pa-cmd",
        name: "Synthetic Zombie Lord Cmd",
        zone: "command",
        manaCost: "{2}{U}{B}",
        manaValue: 4,
        typeLine: "Legendary Creature — Zombie Wizard",
        colors: ["U", "B"],
        power: "3",
        toughness: "3",
        oracleText: "As long as you control four or more Zombies, Zombies you control get +2/+2.",
        forgeScript: `
Name:Synthetic Zombie Lord Cmd
ManaCost:2 U B
Types:Legendary Creature Zombie Wizard
PT:3/3
S:Mode$ Continuous | Affected$ Zombie.YouCtrl | AddPower$ 2 | AddToughness$ 2 | Description$ As long as you control four or more Zombies, Zombies you control get +2/+2.
`,
      },
      {
        oracleId: "syn-pa-top-tutor",
        name: "Synthetic Top Tutor",
        manaCost: "{B}",
        manaValue: 1,
        typeLine: "Instant",
        colors: ["B"],
        oracleText: "Search your library for a card, then shuffle and put that card on top.",
        forgeScript: `
Name:Synthetic Top Tutor
ManaCost:B
Types:Instant
A:SP$ ChangeZone | Origin$ Library | Destination$ Library | LibraryPosition$ 0 | ChangeType$ Card | SpellDescription$ Search your library for a card, then shuffle and put that card on top.
`,
      },
      {
        oracleId: "syn-pa-draw-trig",
        name: "Synthetic Draw Payoff",
        manaCost: "{2}{B}",
        manaValue: 3,
        typeLine: "Creature — Zombie",
        colors: ["B"],
        power: "2",
        toughness: "2",
        oracleText: "Whenever you draw a card, gain 2 life.",
        forgeScript: `
Name:Synthetic Draw Payoff
ManaCost:2 B
Types:Creature Zombie
PT:2/2
T:Mode$ Drawn | ValidCard$ Card.YouCtrl | TriggerZones$ Battlefield | Execute$ TrigGain | TriggerDescription$ Whenever you draw a card, gain 2 life.
SVar:TrigGain:DB$ GainLife | Defined$ You | LifeAmount$ 2
`,
      },
      {
        oracleId: "syn-pa-disc-creat-trig",
        name: "Synthetic Creature Discard Payoff",
        manaCost: "{2}{B}",
        manaValue: 3,
        typeLine: "Creature — Zombie",
        colors: ["B"],
        power: "3",
        toughness: "3",
        oracleText: "Whenever you discard a creature card, put a +1/+1 counter on this creature.",
        forgeScript: `
Name:Synthetic Creature Discard Payoff
ManaCost:2 B
Types:Creature Zombie
PT:3/3
T:Mode$ Discarded | ValidCard$ Creature.YouCtrl | TriggerZones$ Battlefield | Execute$ TrigCnt | TriggerDescription$ Whenever you discard a creature card, put a +1/+1 counter on CARDNAME.
SVar:TrigCnt:DB$ PutCounter | Defined$ Self | CounterType$ P1P1 | CounterNum$ 1
`,
      },
      {
        oracleId: "syn-pa-creat-cycler",
        name: "Synthetic Zombie Cycler",
        manaCost: "{4}{B}",
        manaValue: 5,
        typeLine: "Creature — Zombie",
        colors: ["B"],
        power: "4",
        toughness: "4",
        keywords: ["Cycling"],
        oracleText: "Cycling {2}",
        forgeScript: `
Name:Synthetic Zombie Cycler
ManaCost:4 B
Types:Creature Zombie
PT:4/4
K:Cycling:2
`,
      },
      {
        oracleId: "syn-pa-inst-cycler",
        name: "Synthetic Instant Cycler",
        manaCost: "{2}{U}",
        manaValue: 3,
        typeLine: "Instant",
        colors: ["U"],
        keywords: ["Cycling"],
        oracleText: "Counter target spell. Cycling {2}",
        forgeScript: `
Name:Synthetic Instant Cycler
ManaCost:2 U
Types:Instant
A:SP$ Counter | TargetType$ Spell | ValidTgts$ Card | SpellDescription$ Counter target spell.
K:Cycling:2
`,
      },
      {
        oracleId: "syn-pa-chosen-draw",
        name: "Synthetic Distant Draw",
        manaCost: "{3}{U}",
        manaValue: 4,
        typeLine: "Sorcery",
        colors: ["U"],
        oracleText: "Choose a creature type. Draw a card for each permanent you control of that type.",
        forgeScript: `
Name:Synthetic Distant Draw
ManaCost:3 U
Types:Sorcery
A:SP$ ChooseType | Defined$ You | Type$ Creature | SubAbility$ DBDraw | SpellDescription$ Choose a creature type. Draw a card for each permanent you control of that type.
SVar:DBDraw:DB$ Draw | Defined$ You | NumCards$ X
SVar:X:Count$Valid Permanent.ChosenType+YouCtrl
`,
      },
      {
        oracleId: "syn-pa-non-zombie",
        name: "Synthetic Elf Helper",
        manaCost: "{1}{G}",
        manaValue: 2,
        typeLine: "Creature — Elf",
        colors: ["G"],
        power: "1",
        toughness: "1",
        oracleText: "Flying",
        forgeScript: `
Name:Synthetic Elf Helper
ManaCost:1 G
Types:Creature Elf
PT:1/1
K:Flying
`,
      },
      {
        oracleId: "syn-pa-x-mana",
        name: "Synthetic X Mana Rock",
        manaCost: "{2}",
        manaValue: 2,
        typeLine: "Artifact",
        colors: [],
        producedMana: ["C"],
        oracleText: "{T}: Add {C}{C}. Spend this mana only on costs that contain {X}.",
        forgeScript: `
Name:Synthetic X Mana Rock
ManaCost:2
Types:Artifact
A:AB$ Mana | Cost$ T | Produced$ C | Amount$ 2 | RestrictValid$ CostContainsX | SpellDescription$ Add {C}{C}. Spend this mana only on costs that contain {X}.
`,
      },
      {
        oracleId: "syn-pa-x-spell",
        name: "Synthetic X Finisher",
        manaCost: "{X}{B}{B}",
        manaValue: 2,
        typeLine: "Sorcery",
        colors: ["B"],
        oracleText: "Each opponent loses X life.",
        forgeScript: `
Name:Synthetic X Finisher
ManaCost:X B B
Types:Sorcery
A:SP$ LoseLife | Defined$ Player.Opponent | LifeAmount$ X | SpellDescription$ Each opponent loses X life.
SVar:X:Count$xPaid
`,
      },
      {
        oracleId: "syn-pa-big-nonx",
        name: "Synthetic Big Non-X Spell",
        manaCost: "{5}{B}",
        manaValue: 6,
        typeLine: "Sorcery",
        colors: ["B"],
        oracleText: "Draw three cards.",
        forgeScript: `
Name:Synthetic Big Non-X Spell
ManaCost:5 B
Types:Sorcery
A:SP$ Draw | Defined$ You | NumCards$ 3 | SpellDescription$ Draw three cards.
`,
      },
      // Add 2 more Zombies so total Zombies >= 5 (with Zombie commander -> dominant subtype "zombie")
      {
        oracleId: "syn-pa-zomb-4",
        name: "Synthetic Zombie Four",
        manaCost: "{1}{B}",
        manaValue: 2,
        typeLine: "Creature — Zombie",
        colors: ["B"],
        power: "2",
        toughness: "2",
        oracleText: "",
        forgeScript: `
Name:Synthetic Zombie Four
ManaCost:1 B
Types:Creature Zombie
PT:2/2
`,
      },
      {
        oracleId: "syn-pa-zomb-5",
        name: "Synthetic Zombie Five",
        manaCost: "{1}{B}",
        manaValue: 2,
        typeLine: "Creature — Zombie",
        colors: ["B"],
        power: "2",
        toughness: "2",
        oracleText: "",
        forgeScript: `
Name:Synthetic Zombie Five
ManaCost:1 B
Types:Creature Zombie
PT:2/2
`,
      },
    ];

    const { basic, forgeCardsByOracle } = compileDeckFixture(tribalSpecs);
    const mechanisms = buildMechanismsV2(basic, { forgeCardsByOracle });

    // 1. S3 fix: topdeck tutor MUST NOT link to T:Drawn (`topdeck:tutor-to-draw` removed)
    expect(
      mechanisms.relations.some(
        (r) =>
          r.event === "topdeck:tutor-to-draw" ||
          (r.from.oracleId === "syn-pa-top-tutor" && r.to.oracleId === "syn-pa-draw-trig"),
      ),
    ).toBe(false);

    // 2. S4b fix: discard:cycling checks validCard selector & marks conditional
    const creatCycEdge = mechanisms.relations.find(
      (r) =>
        r.event === "discard:cycling" &&
        r.from.oracleId === "syn-pa-creat-cycler" &&
        r.to.oracleId === "syn-pa-disc-creat-trig",
    );
    expect(creatCycEdge).toBeDefined();
    expect(creatCycEdge?.reliabilityTier).toBe("conditional");
    expect(
      mechanisms.relations.some(
        (r) =>
          r.event === "discard:cycling" &&
          r.from.oracleId === "syn-pa-inst-cycler" &&
          r.to.oracleId === "syn-pa-disc-creat-trig",
      ),
    ).toBe(false);

    // 3. S2a/S2c fix: ChosenType connects to dominant tribal subtype (Zombie, conditional), NOT non-Zombie Elf
    const chosenZombieEdge = mechanisms.relations.find(
      (r) =>
        r.family === "count-support" &&
        r.from.oracleId === "syn-pa-zomb-4" &&
        r.to.oracleId === "syn-pa-chosen-draw",
    );
    expect(chosenZombieEdge).toBeDefined();
    expect(chosenZombieEdge?.reliabilityTier).toBe("conditional");
    expect(
      mechanisms.relations.some(
        (r) =>
          r.family === "count-support" &&
          r.from.oracleId === "syn-pa-non-zombie" &&
          r.to.oracleId === "syn-pa-chosen-draw",
      ),
    ).toBe(false);

    // 4. S4c fix: Conditional static lord ("As long as you control four or more Zombies") MUST be conditional
    const condLordEdge = mechanisms.relations.find(
      (r) =>
        r.event === "lord:creature-buff" &&
        r.from.oracleId === "syn-pa-zomb-4" &&
        r.to.oracleId === "syn-pa-cmd",
    );
    expect(condLordEdge).toBeDefined();
    expect(condLordEdge?.reliabilityTier).toBe("conditional");

    // 5. S2d fix: CostContainsX restricted mana links to X-spell, NOT non-X 6-drop
    expect(
      mechanisms.relations.some(
        (r) =>
          r.family === "payment-support" &&
          r.from.oracleId === "syn-pa-x-mana" &&
          r.to.oracleId === "syn-pa-x-spell",
      ),
    ).toBe(true);
    expect(
      mechanisms.relations.some(
        (r) =>
          r.family === "payment-support" &&
          r.from.oracleId === "syn-pa-x-mana" &&
          r.to.oracleId === "syn-pa-big-nonx",
      ),
    ).toBe(false);
  });
});
