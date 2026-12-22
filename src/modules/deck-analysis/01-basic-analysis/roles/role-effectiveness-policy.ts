/** Heuristic role units, internal to the versioned handoff. Channels have independent cost anchors. */
export const ROLE_EFFECTIVENESS_POLICY = {
  version: "RoleEffectivenessPolicy@1",
  maximumUnits: 2.2,
  selection: { maximumDepthForUnits: 8 },
  protection: {
    referenceCoverageWeight: 0.6,
    maximumPaymentAlternatives: 32,
    scope: {
      player: 0.65,
      "single-permanent": 0.72,
      "team-creatures": 1.1,
      "team-permanents": 1.45,
      "restricted-permanents": 0,
      "attached-permanent": 0.72,
      "source-permanent": 0.35,
      "stack-object": 0,
      unresolved: 0,
    },
    threats: {
      "targeted-destroy": 0.2,
      "untargeted-destroy": 0.2,
      "lethal-damage": 0.15,
      "targeted-exile": 0.15,
      "targeted-bounce": 0.1,
      "targeted-toughness-reduction": 0.1,
      "untargeted-exile": 0.05,
      "untargeted-bounce": 0.05,
      "untargeted-toughness-reduction": 0.05,
      sacrifice: 0.05,
      "player-targeting": 0.4,
      "player-damage": 0.4,
      "player-life-loss": 0.3,
    },
  },
  removal: {
    maximumModeOptions: 8,
    maximumModeCombinations: 64,
    typeBreadth: {
      Creature: 1,
      Artifact: 0.72,
      Enchantment: 0.72,
      Planeswalker: 0.6,
      Battle: 0.4,
      Land: 0.5,
    },
    minimumBreadth: 0.55,
    maximumBreadth: 1.25,
    restrictedSelector: 0.78,
    opponentChooses: 0.72,
    asymmetricWipe: 1.15,
    damageReference: 4,
    damage: 0.85,
    toughnessReduction: 1.05,
    tap: 0.3,
    library: 0.95,
    sacrifice: 1.05,
    abilityLoss: 0.65,
    compensation: { life: 0.97, land: 0.86, token: 0.9, card: 0.85, randomPermanent: 0.82 },
  },
  channels: {
    "hand-replenishment": { anchor: 2, costSlope: 0.12, repetition: 1.35, instant: 1 },
    filtering: { anchor: 1, costSlope: 0.17, repetition: 1.15, instant: 1.03 },
    "resource-access": { anchor: 4, costSlope: 0.12, repetition: 1.3, instant: 1 },
    "sustained-ramp": { anchor: 2, costSlope: 0.18, repetition: 1, instant: 1 },
    "burst-ramp": { anchor: 1, costSlope: 0.2, repetition: 1, instant: 1 },
    "spot-removal": { anchor: 2, costSlope: 0.22, repetition: 1.15, instant: 1.15 },
    "board-wipe": { anchor: 4, costSlope: 0.12, repetition: 1.15, instant: 1.15 },
    counterspell: { anchor: 2, costSlope: 0.21, repetition: 1.15, instant: 1 },
    protection: { anchor: 2, costSlope: 0.18, repetition: 1.18, instant: 1.1 },
    tutor: { anchor: 2, costSlope: 0.25, repetition: 1.2, instant: 1.12 },
    stax: { anchor: 2, costSlope: 0.16, repetition: 1, instant: 1 },
    recursion: { anchor: 2, costSlope: 0.14, repetition: 1.3, instant: 1.08 },
  },
  quality: {
    replacementDraw: 0.35,
    singleEtbDraw: 0.55,
    netDraw: 0.85,
    permanentMana: 1,
    manaCreature: 0.9,
    bounce: 0.55,
    destroy: 1,
    exile: 1.2,
    selection: 0.35,
    taxCounter: 0.65,
    hardCounter: 1.05,
    narrow: 0.7,
    wide: 1.25,
    singleProtection: 0.72,
    teamProtection: 1.45,
    tutorHand: 1.2,
    tutorTop: 0.85,
    tutorGraveyard: 0.75,
    tutorBattlefield: 1.35,
    recursionHand: 0.85,
    reanimation: 1.35,
    attackTax: 0.65,
    engineAccess: 1,
  },
} as const;

/** Declared structural reference, never observed opponent decks or a probability
 * of executing the ability. Historical intrinsic units above keep their identity. */
export const ROLE_RESOURCE_ACCESS_REFERENCE_POLICY = Object.freeze({
  version: "RoleResourceAccessReferencePolicy@1",
  baseRolePolicy: ROLE_EFFECTIVENESS_POLICY,
  referenceTurn: 7,
  referencePlayers: 4,
  referenceLife: 40,
  referenceOtherHandCards: 1,
  opponentPool: { lands: 40, nonlands: 60, nonlandManaCost: 3 },
  laterWindowUtility: 0.9,
  persistentAccessUtility: 0.9,
  costScope: "colour-relaxed-printed-mana-equivalents",
  outcomeScope: "conditional-opportunities-not-resolved-benefits",
  dpBudget: { maximumStates: 20000, maximumOperations: 500000 },
});

export const ORDERED_LIBRARY_COST_POLICY = Object.freeze({
  version: "OrderedLibraryCostPolicy@1",
  action: "first-payable-mana-life-land-priority-on-current-top-only",
  blockedTop: "stop-not-skip",
  physicalCards: "without-replacement",
  sourcePayment: "before-observing-top",
  timing: "declared-own-main-phase-reference",
  chance: "counter-sha256-rejection-sampling",
  exactMaximumPopulation: 6,
  sampleCount: 1024,
  confidenceLevel: 0.95,
  maximumOperations: 1000000,
  lifetime: "single-reference-window-not-trigger-frequency",
  chanceClasses: "identical-cost-and-land-choices-retaining-physical-counts",
  constantRoot: "analytic-zero-before-chance",
});
export const ROLE_RESOURCE_ACCESS_REFERENCE_V2_POLICY = Object.freeze({
  ...ROLE_RESOURCE_ACCESS_REFERENCE_POLICY,
  version: "RoleResourceAccessReferencePolicy@2",
  topLibraryPolicy: ORDERED_LIBRARY_COST_POLICY,
  topScope: "conditional-ordered-cost-reference",
  unknownTargets: "explicit-supported-scenario-blockers",
  planWindowSelection: "earliest-typical-accepted-exact-use-reference",
});

export type RoleChannel = keyof typeof ROLE_EFFECTIVENESS_POLICY.channels;
export const ROLE_EFFECTIVENESS_V2_POLICY = Object.freeze({
  ...ROLE_EFFECTIVENESS_POLICY,
  version: "RoleEffectivenessPolicy@2",
  stack: {
    spellTypes: [
      "Artifact",
      "Battle",
      "Creature",
      "Enchantment",
      "Instant",
      "Kindred",
      "Planeswalker",
      "Sorcery",
    ],
    restrictedTarget: 0.78,
    restrictedController: 0.85,
    abilityOnly: 0.8,
    redirection: 0.65,
    stackExile: 1.15,
    temporaryHand: 0.65,
    temporaryLibrary: 0.8,
    minimumBreadth: 0.45,
    compensation: { "create-token": 0.9, draw: 0.85, search: 0.86 },
    taxReference: 3,
    minimumTaxQuality: 0.3,
    maximumModeEffects: 8,
    maximumPaymentOptions: 16,
    benefitOwnership: "separate-role-no-counter-bonus",
    scope: "structural-reference-not-opposing-stack-frequency",
  },
});
export type RoleUnitFactors = {
  mana: number;
  scope: number;
  quality: number;
  repeatable: boolean;
  instant: boolean;
};
export const ROLE_EFFECTIVENESS_V3_POLICY = Object.freeze({
  ...ROLE_EFFECTIVENESS_V2_POLICY,
  version: "RoleEffectivenessPolicy@3",
  lifecycle: {
    maximumModes: 512,
    referenceManaBudget: 3,
    referenceLife: 40,
    ramp: {
      artifact: 1,
      creature: 0.9,
      land: 1.05,
      consumed: 0.9,
      additionalCard: 0.82,
      restricted: 0.8,
      sourceActivationReference: 1,
    },
    restriction: {
      prohibition: 1.5,
      quota: 1.35,
      "forced-tax": 1.1,
      "attack-tax": 0.75,
      "graveyard-replacement": 1.4,
      "graveyard-removal": 0.9,
      "triggered-counter": 1.05,
      opponentsOnly: 1.08,
      typeRestricted: 0.85,
      conditional: 0.85,
    },
    recursion: {
      "return-hand": 0.85,
      "return-battlefield": 1.35,
      "cast-from-graveyard": 1.15,
      "play-from-graveyard": 0.85,
      typeRestricted: 0.85,
      lifeCostScale: 40,
      exileCardCost: 0.9,
    },
    referenceScope:
      "conditional-one-use-cost-and-target-reference-not-arrival-or-trigger-frequency",
    conflictOwnership: "accepted-existing-anti-synergy-deduction-only-no-second-role-penalty",
  },
});
export const ROLE_EFFECTIVENESS_V4_POLICY = Object.freeze({
  ...ROLE_EFFECTIVENESS_V3_POLICY,
  version: "RoleEffectivenessPolicy@4",
  conditionalRemoval: {
    chosenValue: 3,
    availableLife: 40,
    availableMana: 6,
    lifeCostScale: 40,
    maximumChosenValue: 10000,
    scope: "declared-cost-and-threshold-not-observed-board" as const,
    lifePayment: "must-survive-without-other-life-effects",
  },
  recursionTargetReference: "own-potential-target-or-explicit-unquantified-opponent-pool",
});

export function evaluateRoleUnits(channel: RoleChannel, factors: RoleUnitFactors) {
  const { mana, scope, quality, repeatable, instant } = factors;
  if (![mana, scope, quality].every((v) => Number.isFinite(v) && v >= 0))
    throw new Error("Invalid role effectiveness factors");
  const curve = ROLE_EFFECTIVENESS_POLICY.channels[channel];
  const costFactor = Math.exp(-curve.costSlope * (mana - curve.anchor));
  const units =
    quality *
    scope *
    costFactor *
    (repeatable ? curve.repetition : 1) *
    (instant ? curve.instant : 1);
  return Math.round(10000 * Math.min(ROLE_EFFECTIVENESS_POLICY.maximumUnits, units)) / 10000;
}

export const ROLE_EFFECTIVENESS_V5_POLICY = Object.freeze({
  ...ROLE_EFFECTIVENESS_V4_POLICY,
  version: "RoleEffectivenessPolicy@5",
  drawScalingReference: {
    initialCounters: 0,
    ownTurnUses: 3,
    availableLife: 40,
    availableMana: 12,
    scope: "conditional-own-turn-capacity-not-trigger-frequency",
  },
});

export const ROLE_EFFECTIVENESS_V6_POLICY = Object.freeze({
  ...ROLE_EFFECTIVENESS_V5_POLICY,
  version: "RoleEffectivenessPolicy@6",
  drawTriggers: {
    scheduledCapacity: 1,
    openEventCapacity: 1.5,
    setupDependency: 0.75,
    ordinalGate: 0.8,
    restrictedEvent: 0.8,
    denialManaReference: 1,
    lifeReference: 40,
    maintenanceDependency: 0.85,
    scope: "structural-capacity-not-trigger-frequency",
  },
});

/** Comparative opportunity units under declared activity references. They are
 * neither event-count forecasts nor opponent payment probabilities. */
export const DRAW_TRIGGER_OPPORTUNITY_POLICY = Object.freeze({
  version: "DrawTriggerOpportunityPolicy@1",
  selectedProfile: "standard" as const,
  profiles: [
    {
      profile: "quiet" as const,
      opponentSpell: 1.5,
      opponentZoneSpell: 0.5,
      opponentCard: 1.25,
      opponentNthCard: 0.25,
    },
    {
      profile: "standard" as const,
      opponentSpell: 3,
      opponentZoneSpell: 0.75,
      opponentCard: 1.5,
      opponentNthCard: 0.5,
    },
    {
      profile: "spell-heavy" as const,
      opponentSpell: 4.5,
      opponentZoneSpell: 1,
      opponentCard: 2,
      opponentNthCard: 0.75,
    },
  ],
  scheduled: 1,
  otherConditional: 1.5,
  scope: "declared-structural-opportunity-not-observed-events" as const,
  ordinalGateOwnership: "opportunity-class-only-no-second-condition-discount",
  activitySelection: "explicit-reference-not-inferred-from-own-power-score",
  costOwnership: "existing-role-cost-curve-only-no-second-deployment-penalty",
});
export const ROLE_EFFECTIVENESS_V7_POLICY = Object.freeze({
  ...ROLE_EFFECTIVENESS_V6_POLICY,
  version: "RoleEffectivenessPolicy@7",
  drawTriggerOpportunities: DRAW_TRIGGER_OPPORTUNITY_POLICY,
});

export const ROLE_EFFECTIVENESS_V8_POLICY = Object.freeze({
  ...ROLE_EFFECTIVENESS_V7_POLICY,
  version: "RoleEffectivenessPolicy@8",
  drawChoiceReferences: {
    policyVersion: "PerCardDrawChoicePolicy@1",
    ownTurnUses: ROLE_EFFECTIVENESS_V5_POLICY.drawScalingReference.ownTurnUses,
    availableLife: ROLE_EFFECTIVENESS_V5_POLICY.drawScalingReference.availableLife,
    lifeReference: ROLE_EFFECTIVENESS_V6_POLICY.drawTriggers.lifeReference,
    selection: "maximize-mean-life-weighted-net-hand-under-one-constant-branch-reference",
    ownership: "selected-reference-only-never-combine-free-return-and-paid-retention",
    scope: "conditional-repeated-use-budget-not-observed-game-or-player-choice",
  },
  ownStepOpportunities: {
    scope: "one-ordinary-own-step-reference-not-hard-per-turn-limit",
    cadence: "upkeep-draw-first-main-end-step",
    conditionOwnership: "complete-source-optional-choice-not-a-second-setup-discount",
  },
});
