/**
 * S-21@7.0.0 Foundation Tests (Stage 2 + Stage 3):
 * Synthetic ForgeCardIR fixtures verifying:
 * - Three-state `strict-synergy` selector evaluation vs B-01 `upper-bound` preservation
 * - `oncePerTurn` pseudo-loop exclusion (with flicker/copy-recovery reset exception)
 * - Token matcher fields (`keywords`, `supertypes`, `toughness`, `Changeling`, `!token`)
 * - Restricted mana (`manaProduction.restrictValid`) in `payment-support`
 */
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
  evaluateForgeSelectorPool,
  lexForgeCardScript,
  parseForgeSelector,
  type ForgeCardIR,
  type ForgeTokenSpec,
} from "@/modules/data-foundation/forge-compiler";
import {
  buildBasicAnalysisV2,
  type RoleAwareBasicHandoff as BasicAnalysisHandoffV7,
} from "../../01-basic-analysis/basic-v2";
import { buildMechanismsV2 } from "../synergies/mechanism-engine-v2";
import { tokenSpecMatchesSelector } from "../synergies/engine/forge-token-matcher";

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
    "c_1_1_shapeshifter_changeling",
    {
      scriptId: "c_1_1_shapeshifter_changeling",
      name: "Shapeshifter",
      colors: [],
      types: ["Creature", "Shapeshifter"],
      supertypes: [],
      cardTypes: ["Creature"],
      subtypes: ["Shapeshifter"],
      power: "1",
      toughness: "1",
      hasDynamicPt: false,
      keywords: ["Changeling"],
      producesMana: false,
      producedManaColors: [],
      oracle: null,
    },
  ],
  [
    "g_4_4_beast",
    {
      scriptId: "g_4_4_beast",
      name: "Beast",
      colors: ["G"],
      types: ["Creature", "Beast"],
      supertypes: [],
      cardTypes: ["Creature"],
      subtypes: ["Beast"],
      power: "4",
      toughness: "4",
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
    manaCost: spec.manaCost ?? "{1}{U}",
    colors: spec.colors ?? ["U"],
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
        manaCost: spec.manaCost ?? "{1}{U}",
        typeLine: spec.typeLine,
        oracleText: spec.oracleText,
        colors: spec.colors ?? ["U"],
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
      oracleId: "syn-basic-island",
      name: "Island",
      zone: "main",
      quantity: padQty,
      manaCost: null,
      manaValue: 0,
      typeLine: "Basic Land — Island",
      colors: [],
      colorIdentity: ["U"],
      producedMana: ["U"],
      oracleText: "({T}: Add {U}.)",
      forgeScript: `
Name:Island
ManaCost:no cost
Types:Basic Land Island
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
    name: "Synthetic S21 v7 Foundation Fixture",
    commanders: commanders.map((c) => ({ ...c, zone: "command" as const })),
    mainboard: mainboard.map((c) => ({ ...c, zone: "main" as const })),
    source: { kind: "text" },
    cardDataVersion: "2026-12-28",
    policyVersion: POLICY.version,
    dataVersions: { cardData: "2026-12-28", commanderPolicy: POLICY.version },
    createdAt: "2026-12-28T00:00:00Z",
  };
  const draft: ResolvedDeckDraft = {
    name: "Synthetic S21 v7 Foundation Fixture",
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

describe("S-21@7.0.0 Stage 2 — Foundational Defect Fixes (2a–2d)", () => {
  it("2a: rejects hand self-selection / unresolved rawQualifiers in strict-synergy, marks dynamic state predicates conditional, and keeps B-01 upper-bound unchanged", () => {
    const { basic, forgeCardsByOracle } = compileDeckFixture([
      {
        oracleId: "syn-cmd",
        name: "Synthetic Archivist",
        zone: "command",
        manaCost: "{1}{W}{U}",
        manaValue: 3,
        typeLine: "Legendary Creature — Wizard",
        power: "2",
        toughness: "3",
        oracleText: "{T}: Draw a card.",
        forgeScript: `
Name:Synthetic Archivist
ManaCost:1 W U
Types:Legendary Creature Wizard
PT:2/3
A:AB$ Draw | Cost$ T | Defined$ You | NumCards$ 1 | SpellDescription$ Draw a card.
`,
      },
      {
        oracleId: "syn-hand-rack",
        name: "Synthetic Hand Rack",
        manaCost: "{2}",
        manaValue: 2,
        typeLine: "Artifact",
        colors: [],
        oracleText: "{1}, {T}: Exile any number of cards from your hand face down.",
        forgeScript: `
Name:Synthetic Hand Rack
ManaCost:2
Types:Artifact
A:AB$ ChangeZone | Cost$ 1 T | Origin$ Hand | Destination$ Exile | ChangeType$ Card.YouOwn | ChangeNum$ X | SpellDescription$ Exile any number of cards from your hand.
SVar:X:Count$Valid Card.YouOwn
`,
      },
      {
        oracleId: "syn-tapped-counter",
        name: "Synthetic Harvest Scaler",
        manaCost: "{2}{G}",
        manaValue: 3,
        typeLine: "Sorcery",
        colors: ["G"],
        oracleText: "Draw X cards, where X is the number of tapped creatures you control.",
        forgeScript: `
Name:Synthetic Harvest Scaler
ManaCost:2 G
Types:Sorcery
A:SP$ Draw | Defined$ You | NumCards$ X | SpellDescription$ Draw X cards, where X is the number of tapped creatures you control.
SVar:X:Count$Valid Creature.tapped+YouCtrl
`,
      },
      {
        oracleId: "syn-named-scaler",
        name: "Synthetic Named Ritual",
        manaCost: "{R}",
        manaValue: 1,
        typeLine: "Sorcery",
        colors: ["R"],
        oracleText: "Add {R} for each card named Synthetic Named Ritual in your graveyard.",
        forgeScript: `
Name:Synthetic Named Ritual
ManaCost:R
Types:Sorcery
A:SP$ Mana | Produced$ R | Amount$ X | SpellDescription$ Add R for each card named Synthetic Named Ritual.
SVar:X:Count$ValidGraveyard Card.namedSynthetic Named Ritual
`,
      },
    ]);

    const mechanisms = buildMechanismsV2(basic, { forgeCardsByOracle });

    // 1. Hand self-selection (`Card.YouOwn`) produces zero count-support edges
    expect(
      mechanisms.relations.filter(
        (r) => r.family === "count-support" && r.to.oracleId === "syn-hand-rack",
      ),
    ).toHaveLength(0);

    // 2. Unresolved rawQualifier (`named...`) produces zero count-support edges
    expect(
      mechanisms.relations.filter(
        (r) => r.family === "count-support" && r.to.oracleId === "syn-named-scaler",
      ),
    ).toHaveLength(0);

    // 3. Dynamic state predicate (`Creature.tapped+YouCtrl`) matches creatures with tier = "conditional"
    const tappedEdges = mechanisms.relations.filter(
      (r) => r.family === "count-support" && r.to.oracleId === "syn-tapped-counter",
    );
    expect(tappedEdges.length).toBeGreaterThanOrEqual(1);
    expect(tappedEdges.every((e) => e.reliabilityTier === "conditional")).toBe(true);

    // 4. B-01 default `upper-bound` behavior is strictly preserved
    const namedSel = parseForgeSelector("Card.namedSynthetic Named Ritual");
    const upperBound = evaluateForgeSelectorPool(namedSel, basic.cardFacts, { zone: "graveyard" });
    expect(upperBound.status).toBe("typed-upper-bound");
    expect(upperBound.matchingOracleIds.length).toBe(basic.cardFacts.length);

    const strictRes = evaluateForgeSelectorPool(namedSel, basic.cardFacts, {
      zone: "graveyard",
      mode: "strict-synergy",
    });
    expect(strictRes.matchingOracleIds).toHaveLength(0);
  });

  it("2b: excludes oncePerTurn abilities from candidateLoops", () => {
    const { basic, forgeCardsByOracle } = compileDeckFixture([
      {
        oracleId: "syn-opt-cmd",
        name: "Synthetic Once-Per-Turn Maker",
        zone: "command",
        manaCost: "{1}{W}{B}",
        manaValue: 3,
        typeLine: "Legendary Creature — Advisor",
        power: "2",
        toughness: "2",
        oracleText:
          "Whenever another creature you control dies, create a 1/1 white Bird creature token with flying. This ability triggers only once each turn.",
        forgeScript: `
Name:Synthetic Once-Per-Turn Maker
ManaCost:1 W B
Types:Legendary Creature Advisor
PT:2/2
T:Mode$ ChangesZone | Origin$ Battlefield | Destination$ Graveyard | ValidCard$ Creature.Other+YouCtrl | TriggerZones$ Battlefield | ActivationLimit$ 1 | Execute$ TrigTok | TriggerDescription$ Whenever another creature you control dies, create a 1/1 Bird token. This ability triggers only once each turn.
SVar:TrigTok:DB$ Token | TokenAmount$ 1 | TokenScript$ w_1_1_bird_flying | TokenOwner$ You
`,
      },
      {
        oracleId: "syn-free-sac",
        name: "Synthetic Free Altar",
        manaCost: "{2}",
        manaValue: 2,
        typeLine: "Artifact",
        colors: [],
        oracleText: "Sacrifice a creature: Draw a card.",
        forgeScript: `
Name:Synthetic Free Altar
ManaCost:2
Types:Artifact
A:AB$ Draw | Cost$ Sac<1/Creature> | Defined$ You | NumCards$ 1 | SpellDescription$ Draw a card.
`,
      },
    ]);

    const mechanisms = buildMechanismsV2(basic, { forgeCardsByOracle });

    // Edges between them still exist (token-to-sacrifice & dies-trigger),
    // but the 2-card pseudo-loop MUST be excluded because the maker is oncePerTurn!
    expect(
      mechanisms.relations.some(
        (r) =>
          r.family === "token-to-sacrifice" &&
          r.from.oracleId === "syn-opt-cmd" &&
          r.to.oracleId === "syn-free-sac",
      ),
    ).toBe(true);
    expect(
      mechanisms.relations.some(
        (r) =>
          r.family === "dies-trigger" &&
          r.from.oracleId === "syn-free-sac" &&
          r.to.oracleId === "syn-opt-cmd",
      ),
    ).toBe(true);
    expect(mechanisms.candidateLoops).toHaveLength(0);
  });

  it("2c: matches token keywords, supertypes, toughness, Changeling, and rejects !token", () => {
    const flyingBird = SYNTHETIC_TOKEN_MAP.get("w_1_1_bird_flying")!;
    const changeling = SYNTHETIC_TOKEN_MAP.get("c_1_1_shapeshifter_changeling")!;
    const beast = SYNTHETIC_TOKEN_MAP.get("g_4_4_beast")!;

    expect(tokenSpecMatchesSelector(flyingBird, parseForgeSelector("Creature.withFlying"))).toBe(
      true,
    );
    expect(tokenSpecMatchesSelector(beast, parseForgeSelector("Creature.withFlying"))).toBe(false);
    expect(tokenSpecMatchesSelector(beast, parseForgeSelector("Creature.toughnessGE4"))).toBe(true);
    expect(tokenSpecMatchesSelector(flyingBird, parseForgeSelector("Creature.toughnessGE4"))).toBe(
      false,
    );
    expect(tokenSpecMatchesSelector(changeling, parseForgeSelector("Creature.Dragon"))).toBe(true);
    expect(tokenSpecMatchesSelector(changeling, parseForgeSelector("Artifact.Equipment"))).toBe(
      false,
    );
    expect(tokenSpecMatchesSelector(flyingBird, parseForgeSelector("Creature.Legendary"))).toBe(
      false,
    );
    expect(tokenSpecMatchesSelector(flyingBird, parseForgeSelector("Creature.!token"))).toBe(false);
  });

  it("2d: restricts payment-support edges by manaProduction.restrictValid and rejects unparseable restrictions", () => {
    const { basic, forgeCardsByOracle } = compileDeckFixture([
      {
        oracleId: "syn-cmd-art",
        name: "Synthetic Artificer",
        zone: "command",
        manaCost: "{2}{U}",
        manaValue: 3,
        typeLine: "Legendary Creature — Human Artificer",
        power: "2",
        toughness: "2",
        oracleText: "{4}: Draw a card.",
        forgeScript: `
Name:Synthetic Artificer
ManaCost:2 U
Types:Legendary Creature Human Artificer
PT:2/2
A:AB$ Draw | Cost$ 4 | Defined$ You | NumCards$ 1 | SpellDescription$ Draw a card.
`,
      },
      {
        oracleId: "syn-workshop",
        name: "Synthetic Artifact Workshop",
        manaCost: "{2}",
        manaValue: 2,
        typeLine: "Artifact",
        colors: [],
        producedMana: ["W", "U", "B", "R", "G"],
        oracleText: "{T}: Add two mana of any one color. Spend this mana only to cast artifact spells.",
        forgeScript: `
Name:Synthetic Artifact Workshop
ManaCost:2
Types:Artifact
A:AB$ Mana | Cost$ T | Produced$ Any | Amount$ 2 | RestrictValid$ Spell.Artifact | SpellDescription$ Add two mana of any one color. Spend this mana only to cast artifact spells.
`,
      },
      {
        oracleId: "syn-unparseable-rock",
        name: "Synthetic PowerUp Rock",
        manaCost: "{2}",
        manaValue: 2,
        typeLine: "Artifact",
        colors: [],
        producedMana: ["W", "U", "B", "R", "G"],
        oracleText: "{T}: Add two mana of any one color. Spend this mana only to activate power-up abilities.",
        forgeScript: `
Name:Synthetic PowerUp Rock
ManaCost:2
Types:Artifact
A:AB$ Mana | Cost$ T | Produced$ Any | Amount$ 2 | RestrictValid$ Activated.PowerUp | SpellDescription$ Add two mana of any one color. Spend this mana only to activate power-up abilities.
`,
      },
      {
        oracleId: "syn-big-artifact",
        name: "Synthetic Colossus",
        manaCost: "{6}",
        manaValue: 6,
        typeLine: "Artifact Creature — Construct",
        colors: [],
        power: "6",
        toughness: "6",
        oracleText: "Trample",
        forgeScript: `
Name:Synthetic Colossus
ManaCost:6
Types:Artifact Creature Construct
PT:6/6
K:Trample
`,
      },
      {
        oracleId: "syn-big-sorcery",
        name: "Synthetic Big Sorcery",
        manaCost: "{5}{U}",
        manaValue: 6,
        typeLine: "Sorcery",
        colors: ["U"],
        oracleText: "Draw three cards.",
        forgeScript: `
Name:Synthetic Big Sorcery
ManaCost:5 U
Types:Sorcery
A:SP$ Draw | Defined$ You | NumCards$ 3 | SpellDescription$ Draw three cards.
`,
      },
    ]);

    const mechanisms = buildMechanismsV2(basic, { forgeCardsByOracle });

    // Workshop (`Spell.Artifact`) MUST connect to big artifact, NOT to big sorcery, NOT to non-artifact activated outlet
    const wsEdges = mechanisms.relations.filter(
      (r) => r.family === "payment-support" && r.from.oracleId === "syn-workshop",
    );
    expect(wsEdges.map((e) => e.to.oracleId)).toEqual(["syn-big-artifact"]);

    // Unparseable restriction (`Activated.PowerUp`) MUST fail closed (0 payment-support edges)
    const powerUpEdges = mechanisms.relations.filter(
      (r) => r.family === "payment-support" && r.from.oracleId === "syn-unparseable-rock",
    );
    expect(powerUpEdges).toHaveLength(0);
  });
});

describe("S-21@7.0.0 Stage 3 — Restored Topdeck & Opponent-Action Families", () => {
  it("detects topdeck manipulation -> cast-from-top, forced opponent draw -> opponent draw trigger, and excludes ordinary hand spells from topdeck cast engines", () => {
    const { basic, forgeCardsByOracle } = compileDeckFixture([
      {
        oracleId: "syn-cmd-esper",
        name: "Synthetic Esper Seer",
        zone: "command",
        manaCost: "{1}{W}{U}{B}",
        manaValue: 4,
        typeLine: "Legendary Creature — Sphinx",
        colors: ["W", "U", "B"],
        power: "3",
        toughness: "4",
        oracleText: "Whenever you scry, draw a card.",
        forgeScript: `
Name:Synthetic Esper Seer
ManaCost:1 W U B
Types:Legendary Creature Sphinx
PT:3/4
T:Mode$ Scry | ValidPlayer$ You | Execute$ TrigDraw | TriggerDescription$ Whenever you scry, draw a card.
SVar:TrigDraw:DB$ Draw | Defined$ You | NumCards$ 1
`,
      },
      {
        oracleId: "syn-top-engine",
        name: "Synthetic Top Sight",
        manaCost: "{2}{U}{U}",
        manaValue: 4,
        typeLine: "Enchantment",
        colors: ["U"],
        oracleText: "You may play lands and cast spells from the top of your library.",
        forgeScript: `
Name:Synthetic Top Sight
ManaCost:2 U U
Types:Enchantment
S:Mode$ Continuous | Affected$ Card.TopLibrary+YouOwn | MayPlay$ True | Description$ You may play lands and cast spells from the top of your library.
`,
      },
      {
        oracleId: "syn-scry-top",
        name: "Synthetic Divining Lens",
        manaCost: "{1}",
        manaValue: 1,
        typeLine: "Artifact",
        colors: [],
        oracleText: "{1}, {T}: Scry 2.",
        forgeScript: `
Name:Synthetic Divining Lens
ManaCost:1
Types:Artifact
A:AB$ Scry | Cost$ 1 T | ScryNum$ 2 | SpellDescription$ Scry 2.
`,
      },
      {
        oracleId: "syn-ordinary-spell",
        name: "Synthetic Ordinary Bolt",
        manaCost: "{1}{U}",
        manaValue: 2,
        typeLine: "Instant",
        colors: ["U"],
        oracleText: "Return target creature to its owner's hand.",
        forgeScript: `
Name:Synthetic Ordinary Bolt
ManaCost:1 U
Types:Instant
A:SP$ ChangeZone | ValidTgts$ Creature | Origin$ Battlefield | Destination$ Hand | SpellDescription$ Return target creature to its owner's hand.
`,
      },
      {
        oracleId: "syn-wheel",
        name: "Synthetic Forced Wheel",
        manaCost: "{2}{U}",
        manaValue: 3,
        typeLine: "Sorcery",
        colors: ["U"],
        oracleText: "Each player draws three cards.",
        forgeScript: `
Name:Synthetic Forced Wheel
ManaCost:2 U
Types:Sorcery
A:SP$ Draw | Defined$ Player | NumCards$ 3 | SpellDescription$ Each player draws three cards.
`,
      },
      {
        oracleId: "syn-opp-tax",
        name: "Synthetic Tithe Punisher",
        manaCost: "{3}{W}",
        manaValue: 4,
        typeLine: "Enchantment",
        colors: ["W"],
        oracleText: "Whenever an opponent draws a card, you gain 2 life.",
        forgeScript: `
Name:Synthetic Tithe Punisher
ManaCost:3 W
Types:Enchantment
T:Mode$ Drawn | ValidCard$ Card.OppOwn | TriggerZones$ Battlefield | Execute$ TrigGain | TriggerDescription$ Whenever an opponent draws a card, you gain 2 life.
SVar:TrigGain:DB$ GainLife | Defined$ You | LifeAmount$ 2
`,
      },
    ]);

    const mechanisms = buildMechanismsV2(basic, { forgeCardsByOracle });

    // Topdeck manipulator -> cast-from-top permission
    expect(
      mechanisms.relations.some(
        (r) =>
          r.family === "flash-or-topdeck-synergy" &&
          r.event.startsWith("topdeck:") &&
          r.from.oracleId === "syn-scry-top" &&
          r.to.oracleId === "syn-top-engine",
      ),
    ).toBe(true);

    // Scry -> T:Scry trigger
    expect(
      mechanisms.relations.some(
        (r) =>
          r.family === "flash-or-topdeck-synergy" &&
          r.event === "topdeck:scry-trigger" &&
          r.from.oracleId === "syn-scry-top" &&
          r.to.oracleId === "syn-cmd-esper",
      ),
    ).toBe(true);

    // Ordinary hand spell MUST NOT link to topdeck cast engine
    expect(
      mechanisms.relations.some(
        (r) =>
          r.family === "flash-or-topdeck-synergy" &&
          r.from.oracleId === "syn-ordinary-spell" &&
          r.to.oracleId === "syn-top-engine",
      ),
    ).toBe(false);

    // Forced opponent draw -> opponent draw trigger
    expect(
      mechanisms.relations.some(
        (r) =>
          r.family === "opponent-action-enabler" &&
          r.event.startsWith("opponent:") &&
          r.from.oracleId === "syn-wheel" &&
          r.to.oracleId === "syn-opp-tax",
      ),
    ).toBe(true);
  });
});
