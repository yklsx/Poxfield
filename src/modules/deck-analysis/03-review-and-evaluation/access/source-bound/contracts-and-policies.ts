import {
  createBoundTopSelectionExecutor,
  TOP_SELECTION_POLICY,
  type BoundTopSelectionProgram,
} from "../top-selection-access";
import { BOUND_TARGETED_COUNTER_PROTECTION_POLICY } from "../targeted-counter-protection";
import {
  createBoundEquipmentProtectionExecutor,
  BOUND_EQUIPMENT_PROTECTION_POLICY,
  type BoundEquipmentProtectionProgram,
} from "../equipment-protection";
import {
  createBoundAttachmentDrawExecutor,
  BOUND_ATTACHMENT_DRAW_POLICY,
  type BoundAttachmentDrawProgram,
} from "../attachment-draw-access";
import {
  createBoundScheduledDrawExecutor,
  BOUND_SCHEDULED_DRAW_POLICY,
  type BoundScheduledDrawProgram,
  type ScheduledDrawState,
  type ScheduledDrawStage,
} from "../scheduled-draw-access";
import {
  createBoundSelectionAccessExecutorV2,
  BOUND_MODAL_SELECTION_POLICY,
  type AnySelectionProgram,
  type ModalSelectionChoice,
} from "../modal-selection-access";
import {
  createBoundSelectionAccessExecutor,
  BOUND_SELECTION_ACCESS_POLICY,
} from "../selection-access";
import {
  compileBoundAdditionalCostTutorProgram,
  BOUND_ADDITIONAL_TUTOR_POLICY,
} from "../additional-cost-tutor";
import {
  BOUND_TUTOR_STATE_V3_POLICY,
  compileBoundComponentProgram,
  BOUND_COMPONENT_DEPLOYMENT_POLICY,
  compileBoundPermanentTutorProgram,
  createBoundPermanentTutorExecutor,
  BOUND_PERMANENT_TUTOR_V2_POLICY,
  createBoundTutorExecutorV2,
  compileBoundTutorProgram,
  compileBoundAccessProgram,
  type AccessWindowState,
} from "../access-window";
import {
  RESOURCE_PERMISSION_SHARED_GRANT_POLICY,
  compileResourceAccessGrantProgram,
  executeResourceAccessGrant,
} from "../resource-permission-window";
import {
  BOUND_SUPPORT_OPERATION_V3_POLICY,
  WINDOW_STATE_POLICY,
} from "../../kernel/plan-window-state";
import {
  createDynamicTutorPlanner,
  BOUND_DYNAMIC_TUTOR_EXECUTION_POLICY,
  DYNAMIC_TUTOR_PROPOSAL_POLICY,
  type DynamicTutorState,
} from "../dynamic-tutor";
import {
  createComboStartingFrameExecutor,
  COMBO_STARTING_FRAME_POLICY,
  COMBO_REMAINING_FRAME_POLICY,
} from "../combo-readiness";
import { comboReadinessProgramSchema } from "../combo-readiness-contracts";
import { z } from "zod";
import { createBoundManaExecutor, type ManaWindowState } from "../mana-window";
import { INTEGER_RESOURCE_FRONTIER_POLICY } from "../../kernel/resource-frontier";
import {
  type createBoundComponentExecutor,
  type createBoundComponentExecutorV2,
} from "./physical-support-executor";

export const id = z.string().min(1).max(160),
  count = z.number().int().nonnegative().safe();

export const ids = z.array(id).max(100);

export const zones = ["hand", "library", "battlefield", "graveyard", "exile", "command"] as const;

export const inputSchema = z.strictObject({
  schemaVersion: z.literal("SourceBoundAccessModel@1"),
  knownTopCount: count,
  naturalDraws: count.max(100),
  state: z.strictObject({
    cards: z
      .array(z.strictObject({ physicalId: id, oracleId: id }))
      .min(1)
      .max(100),
    hand: ids,
    library: ids,
    battlefield: ids,
    graveyard: ids,
    exile: ids,
    command: ids,
    knownPhysicalIds: ids,
    phase: z.enum(["main", "response"]),
    life: count.positive(),
    mana: z.strictObject({ W: count, U: count, B: count, R: count, G: count, C: count }),
  }),
  sources: z
    .array(z.strictObject({ physicalId: id, definitionId: id }))
    .min(1)
    .max(100),
  events: z
    .array(
      z.strictObject({
        eventId: id,
        slots: z
          .array(
            z.strictObject({
              zone: z.enum(["hand", "battlefield", "graveyard", "command"]),
              physicalIds: ids.min(1),
            }),
          )
          .min(1)
          .max(8),
      }),
    )
    .min(1)
    .max(8),
  objectiveEventIds: z.array(id).min(1).max(8),
  budget: z.strictObject({
    maximumStates: count.positive().max(10000),
    maximumEdges: count.positive().max(50000),
    maximumCompilerOperations: count.positive().max(1000000),
    maximumArithmeticOperations: count.positive().max(1000000),
    maximumIntegerBits: count.positive().max(32768),
  }),
});

export type Basic = Parameters<typeof compileBoundAccessProgram>[0];

export type Input = z.infer<typeof inputSchema>;

export type OrdinaryAccessProgram = Extract<
  ReturnType<typeof compileBoundAccessProgram>,
  { supported: true }
>["program"];

export type Program = OrdinaryAccessProgram | AnySelectionProgram;

export type PermissionProgram = Extract<
  ReturnType<typeof compileResourceAccessGrantProgram>,
  { supported: true }
>["program"];

export type PermissionWindow = {
  grant: ReturnType<typeof executeResourceAccessGrant>["transitions"][number]["grant"];
  expiresTurn: number;
  consumedPhysicalIds: string[];
};

export type PermissionState = AccessWindowState & {
  permissionWindows?: PermissionWindow[];
  permissionUseCounts?: Record<string, number>;
};

export type Node =
  | { id: string; kind: "terminal"; achievedRouteIds: string[] }
  | { id: string; kind: "chance"; outcomes: Array<{ target: string; weight: number }> }
  | { id: string; kind: "decision"; actions: Array<{ actionId: string; target: string }> };

export type Action =
  | {
      kind: "top-selection-cast";
      physicalId: string;
      definitionId: string;
      remainingMana: AccessWindowState["mana"];
      life: number;
    }
  | {
      kind: "top-selection-choice";
      physicalId: string;
      definitionId: string;
      selected: string[];
      remainder: string[];
    }
  | {
      kind: "equipment-deploy" | "equipment-equip";
      physicalId: string;
      targetPhysicalId?: string;
      remainingMana: AccessWindowState["mana"];
      life: number;
    }
  | {
      kind: "attachment-deploy" | "attachment-equip";
      physicalId: string;
      definitionId: string;
      targetPhysicalId?: string;
      remainingMana: AccessWindowState["mana"];
      life: number;
    }
  | {
      kind: "scheduled-deploy" | "scheduled-trigger";
      physicalId: string;
      definitionId: string;
      remainingMana?: AccessWindowState["mana"];
      life?: number;
    }
  | { kind: "scheduled-optional-draw"; physicalId: string; draw: boolean }
  | {
      kind: "scheduled-per-card";
      physicalId: string;
      cards: Array<{ physicalId: string; action: "pay-life" | "return-top" }>;
    }
  | {
      kind: "selection-cast";
      physicalId: string;
      definitionId: string;
      buyback: boolean;
      modalChoice?: ModalSelectionChoice;
      remainingMana: AccessWindowState["mana"];
      life: number;
    }
  | {
      kind: "selection-choice";
      physicalId: string;
      definitionId: string;
      index: number;
      top: string[];
      moved: string[];
      shuffle?: boolean;
    }
  | {
      kind: "additional-tutor-search";
      physicalId: string;
      definitionId: string;
      sacrificePhysicalId: string;
      sacrificeDestination?: "graveyard" | "command";
      targetPhysicalId: string | null;
      remainingMana: AccessWindowState["mana"];
      life: number;
    }
  | {
      kind: "dynamic-tutor-use";
      sourceAction: Parameters<
        ReturnType<typeof createDynamicTutorPlanner>["executor"]["prepare"]
      >[1];
      remainingMana: AccessWindowState["mana"];
      life: number;
      programHash: string;
    }
  | {
      kind: "component-deploy";
      physicalId: string;
      faceIndex: number;
      programHash: string;
      remainingMana: AccessWindowState["mana"];
      life: number;
    }
  | {
      kind: "permanent-tutor-pay";
      physicalId: string;
      definitionId: string;
      operation: "deploy" | "activate";
      discardPhysicalId?: string;
      remainingMana: AccessWindowState["mana"];
      life: number;
    }
  | {
      kind: "permanent-tutor-search";
      physicalId: string;
      targetPhysicalId: string | null;
      performSearch: boolean;
    }
  | {
      kind: "tutor-search";
      physicalId: string;
      definitionId: string;
      targetPhysicalId: string | null;
      remainingMana: AccessWindowState["mana"];
      life: number;
      knownTopCount: number;
    }
  | { kind: "stop" }
  | {
      kind: "cast";
      physicalId: string;
      definitionId: string;
      remainingMana: AccessWindowState["mana"];
      life: number;
    }
  | {
      kind: "cast-permission-source";
      physicalId: string;
      definitionId: string;
      locator: string;
      remainingMana: AccessWindowState["mana"];
      life: number;
    }
  | { kind: "choose"; definitionId: string; locator: string; classes: string[] }
  | {
      kind: "mana-resource";
      sourceClass: string;
      operation: string;
      mode: unknown;
      remainingMana: AccessWindowState["mana"];
      life: number;
    }
  | { kind: "next-turn"; discardedClasses: string[] }
  | {
      kind: "deterministic-suffix";
      uses: Array<{
        action: Parameters<ReturnType<typeof createBoundManaExecutor>["execute"]>[1];
        remainingMana: AccessWindowState["mana"];
        life: number;
      }>;
    };

export type TutorProgram = Extract<
  ReturnType<typeof compileBoundTutorProgram>,
  { supported: true }
>["program"];

export type PermanentTutorProgram = Extract<
  ReturnType<typeof compileBoundPermanentTutorProgram>,
  { supported: true }
>["program"];

export type AdditionalTutorContext = {
  programs: Map<
    string,
    Extract<
      ReturnType<typeof compileBoundAdditionalCostTutorProgram>,
      { supported: true }
    >["program"]
  >;
};

export type ScheduledContext = {
  programs: Map<string, BoundScheduledDrawProgram>;
  executor: ReturnType<typeof createBoundScheduledDrawExecutor>;
};

export type ScheduledClockState = ScheduledDrawState & {
  scheduledPhase?: {
    stage: ScheduledDrawStage | "natural-draw" | "main";
    pending: string[];
    naturalDue: number;
  };
};

export type DynamicPlannerContext = ReturnType<typeof createDynamicTutorPlanner> & {
  topSelection?: {
    programs: Map<string, BoundTopSelectionProgram>;
    executor: ReturnType<typeof createBoundTopSelectionExecutor>;
  };
  policyEvaluation?: "deferred-observed-ranking@1" | "sampled-chance-demand@1";
  additionalTutors?: AdditionalTutorContext;
  equipmentProtection?: {
    programs: Map<string, BoundEquipmentProtectionProgram & { creature: false; haste: false }>;
    executor: ReturnType<typeof createBoundEquipmentProtectionExecutor>;
  };
  attachmentDraw?: {
    programs: Map<string, BoundAttachmentDrawProgram>;
    executor: ReturnType<typeof createBoundAttachmentDrawExecutor>;
  };
  scheduledDraw?: ScheduledContext;
  selectionAccess?: {
    modal?: true;
    programs: Map<string, AnySelectionProgram>;
    executor:
      | ReturnType<typeof createBoundSelectionAccessExecutor>
      | ReturnType<typeof createBoundSelectionAccessExecutorV2>;
  };
};

export type ComponentContext = {
  programs: Map<
    string,
    Extract<ReturnType<typeof compileBoundComponentProgram>, { supported: true }>["program"]
  >;
  refs: Array<{ oracleId: string; faceIndex: number }>;
  executor:
    | ReturnType<typeof createBoundComponentExecutor>
    | ReturnType<typeof createBoundComponentExecutorV2>;
  withSupport?: true;
  dynamic?: DynamicPlannerContext;
};

export type StartingFrameContext = {
  executors: Map<string, ReturnType<typeof createComboStartingFrameExecutor>>;
  bindings: Array<{ eventId: string; programHash: string; inputHash: string }>;
  startupProgress?: true;
  physicalRecovery?: true;
  physicalSupport?: true;
  components?: ComponentContext;
  classPolicy?: "source-predicate-classes@1" | "oracle-classes@1";
  repeatedNames?: Set<string>;
  countTypes?: string[];
};

export type PermanentTutorContext = {
  policyVersion?: 2;
  programs: Map<string, PermanentTutorProgram>;
  executor: ReturnType<typeof createBoundPermanentTutorExecutor>;
  refs: Array<{ oracleId: string; definitionId: string }>;
  startingFrames?: StartingFrameContext;
};

export type ManaProgram = Extract<
  ReturnType<ReturnType<typeof createBoundManaExecutor>["compile"]>,
  { supported: true }
>["program"];

export type TurnContext = {
  executor: ReturnType<typeof createBoundManaExecutor>;
  byTurn: number;
  manaPrograms: Map<string, ManaProgram>;
  eventCosts: Map<string, string[]>;
  drawRule: ManaWindowState["drawRule"];
  resourceEquivalence?: true;
  support?: BoundTurnSupport;
  tutorSources?: Map<string, TutorProgram>;
  tutorVersion?: 2 | 3;
  tutorExecutor?: ReturnType<typeof createBoundTutorExecutorV2>;
  permanentTutors?: PermanentTutorContext;
};

export type PermissionTurn = {
  permissionSources: Map<string, PermissionProgram>;
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">;
};

export const SOURCE_OBSERVED_POLICY = Object.freeze({
  version: "SourceObservedProgressPolicy@1",
  information: "observed-inventory-and-legal-successors-only",
  futureChance: "not-inspected",
  priority: "immediate-objective-continue-slot-ratio-matched-total-deployed-held-life",
  tieBreak: "source-behavior-then-legal-action-identity",
  optimality: "not-claimed",
});

export const SOURCE_PERMISSION_OBSERVED_POLICY = Object.freeze({
  ...SOURCE_OBSERVED_POLICY,
  version: "SourceObservedProgressPolicy@2",
  heldResources: "hand-or-active-source-bound-exile-permission",
  sourcePayment: "chosen-before-exile-reveal",
  expiration: "controller-turn-index",
  turnAdvance: "last-when-a-declared-permission-source-is-currently-payable",
  priorOptimizations: "disabled-unless-proved-for-permission-state",
});

export const SOURCE_PERMISSION_TRANSITION_POLICY = Object.freeze({
  version: "SourceBoundPermissionTurnPolicy@1",
  manaDemand: "all-selected-access-and-permission-source-costs-plus-mana-source-and-event-costs",
  sourcePayment: "selected-before-hidden-exile-observations",
  permissionMembership: "physical-object-with-consumed-use-and-controller-turn-deadline",
  targetRegions: "exile-remains-exile-until-legal-use",
  activationPayments: "never-modified-by-casting-permission",
});

export const MANA_COLORS = ["W", "U", "B", "R", "G", "C"] as const;

export const RESOURCE_EQUIVALENCE_POLICY = Object.freeze({
  schemaVersion: "ResourceEquivalencePolicy@1",
  slotReachabilityPrune: "distinct-slots-within-remaining-observations",
  absorbingTerminalEquivalence: true,
  currentPhaseDemand: true,
  mergeIdenticalChanceTargets: true,
  pendingObservationPrune:
    "closed-source-grammar-all-events-objective-and-optimistic-acquisitions-exceed-pending-plus-future-draws",
  deterministicPhaseClosure:
    "no-access-programs-next-observation-boundary-full-rewards-and-legal-witness",
  activationPartialOrder:
    "ordinal-free-tap-only-blocks-with-no-available-objective-slots-or-identical-reward-predicates",
  actionEligibility:
    "declared-source-zone-main-window-land-limit-and-actual-tap-readiness-before-transition-expansion",
  paymentPrecheck: "compiled-exact-mana-life-feasibility-before-allocation-enumeration",
  slotMatchingCache: {
    version: 1,
    maximumEntries: 256,
    eviction: "least-recently-used",
    identity: "event-and-exact-physical-slot-eligibility-graph",
    excludes: "payment-rewards-and-future-observations",
  },
  phaseBoundaryDominance: "harmless-free-land-and-zero-permanent-before-cleanup",
  cleanupDominance: "inert-non-source-non-slot-cards-first-without-access-programs",
  persistentResourceDominance: "same-protected-zones-monotone-source-availability-and-life",
  resourceFrontier: INTEGER_RESOURCE_FRONTIER_POLICY,
  immediateAchievementDominance: "attainable-union-is-one-before-any-future-observation",
  localClosureCache: {
    version: 3,
    maximumEntries: 256,
    maximumShapes: 16384,
    eviction: "least-recently-used",
    currentRewardReuse:
      "same-event-costs-protected-zones-and-resource-shape-never-future-probability",
  },
  coloredAcquisitionBound: {
    version: 2,
    maximumDemandStates: 256,
    maximumModes: 10,
    maximumRelaxedStates: 4096,
  },
  totalManaAcquisitionBound: {
    version: 1,
    sourceProduction: "sum-mode-net-upper-bounds-ignore-permanent-deployment-and-readiness",
    libraryComponents: "free-overestimate",
    combination: "maximum-with-colored-bound-not-sum",
  },
  freeLandReordering: "no-hand-exchange-or-competing-land-identity-unique-legend-name",
});

export type CompilerCapacityDiagnostic = {
  schemaVersion: "AccessCompilerCapacityDiagnostic@1";
  resource: "states" | "edges" | "operations";
  allocatedStates: number;
  completedStates: number;
  completedEdges: number;
  compilerOperations: number;
  stageAllocations: Record<string, number>;
  resourceClosureCache: {
    hits: number;
    computations: number;
    storedShapes: number;
    evictions: number;
  };
};

export class SourceBoundAccessError extends Error {
  constructor(
    message: string,
    readonly diagnostics?: CompilerCapacityDiagnostic,
  ) {
    super(message);
  }
}

export function fail(message: string): never {
  throw new SourceBoundAccessError(message);
}

export function unique(values: readonly string[], label: string) {
  if (new Set(values).size !== values.length) fail("Duplicate " + label);
}

export function copy(state: AccessWindowState): AccessWindowState {
  return {
    ...state,
    ...("tutorContinuousEffects" in state
      ? {
          tutorContinuousEffects: structuredClone(
            (state as DynamicTutorState).tutorContinuousEffects,
          ),
          dynamicEntryReceipts: structuredClone((state as DynamicTutorState).dynamicEntryReceipts),
        }
      : {}),
    mana: { ...state.mana },
    knownPhysicalIds: [...state.knownPhysicalIds],
    hand: [...state.hand],
    library: [...state.library],
    battlefield: [...state.battlefield],
    graveyard: [...state.graveyard],
    exile: [...state.exile],
    command: [...state.command],
    ...("permanents" in state
      ? { permanents: structuredClone((state as ManaWindowState).permanents) }
      : {}),
    ...("permissionWindows" in state
      ? {
          permissionWindows: structuredClone((state as PermissionState).permissionWindows),
          permissionUseCounts: { ...(state as PermissionState).permissionUseCounts },
        }
      : {}),
  };
}

/** Compile a conditional access belief model, not a shuffled future-order oracle.
 * Resources are explicitly supplied. This does not infer land drops, opponent
 * responses, a combo's execution, or an unconditional turn success rate. */

export function manaBehavior(program: ManaProgram) {
  return {
    sourceKind: program.sourceKind,
    deploymentCost: program.deploymentCost,
    entersTapped: program.entersTapped,
    creature: program.creature,
    haste: program.haste,
    instant: program.instant,
    modes: program.modes.map((mode) => ({
      costStrings: mode.costStrings,
      tap: mode.tap,
      sacrifice: mode.sacrifice,
      production: mode.production,
    })),
  };
}

export const turnInputSchema = inputSchema.extend({
  schemaVersion: z.literal("SourceBoundTurnAccessModel@1"),
  naturalDraws: count.max(7),
  sources: z.array(inputSchema.shape.sources.element).max(100),
  manaSources: z.array(z.strictObject({ physicalId: id, faceIndex: count })).max(100),
  turnWindow: z.strictObject({
    byTurn: count.min(1).max(10),
    drawRule: z.enum(["multiplayer", "duel-starting-player"]),
  }),
  events: z
    .array(
      inputSchema.shape.events.element.extend({
        manaCosts: z.array(z.string().min(1)).min(1).max(16),
      }),
    )
    .min(1)
    .max(8),
});

export const permissionTurnInputSchema = turnInputSchema.extend({
  schemaVersion: z.literal("SourceBoundTurnAccessModel@3"),
  permissionSources: z
    .array(z.strictObject({ physicalId: id, definitionId: id, locator: z.string().min(1) }))
    .max(100),
});

/** Arrival, deployment and payment are decisions within ONE observed-state
 * distribution. This is still a bounded solitaire model, not combo execution,
 * opponent survival, recovery or a full deck win probability. */

export const originalSourceSamplingSchema = z.strictObject({
  schemaVersion: z.literal("SourceBoundTurnSampling@1"),
  seed: id,
  sampleCount: count.positive(),
  confidenceLevel: z.number().finite().gt(0).lt(1),
  budget: z.strictObject({
    maximumTransitions: count.positive(),
    maximumTotalCompilerOperations: count.positive(),
  }),
});

export const sourceSamplingSchema = z.discriminatedUnion("schemaVersion", [
  originalSourceSamplingSchema,
  originalSourceSamplingSchema.extend({
    schemaVersion: z.literal("SourceBoundTurnSampling@2"),
    intervalMethod: z.enum([
      "simultaneous-Hoeffding-Bernoulli@1",
      "simultaneous-Chernoff-KL-Bernoulli@1",
    ]),
  }),
]);

export const SOURCE_SUPPORT_OBSERVED_POLICY = Object.freeze({
  ...SOURCE_PERMISSION_OBSERVED_POLICY,
  version: "SourceObservedProgressPolicy@3",
  support: "held-source-after-shared-startup-payment",
  priority:
    "immediate-objective-continue-slot-ratio-matched-support-demand-coverage-held-support-deployed-held-life",
  recovery: "declared-removal-then-bound-recovery-and-startup-repayment",
  scope: "conditional-declared-single-threat-not-opponent-frequency-or-route-execution",
});

export const SHARED_SUPPORT_TRANSITION_POLICY = Object.freeze({
  version: "SharedSupportTransitionPolicy@1",
  statePolicy: WINDOW_STATE_POLICY,
  startup: "reserve-current-event-cost-before-bound-support",
  recovery: "remove-target-restore-battlefield-reserve-startup-again",
  physicalSource: "distinct-from-required-components",
  payment: "all-supported-shared-color-and-life-allocations",
});

export const supportDeclarationSchema = z.strictObject({
  eventId: id,
  sourcePhysicalId: id,
  definitionId: id,
  alternativeDefinitionId: id.optional(),
  scenario: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("counter"), threatOracleId: id }),
    z.strictObject({
      kind: z.literal("protect"),
      targetPhysicalId: id,
      threatRemoval: z.enum(["destroy", "exile"]),
      threatIsTargeted: z.boolean(),
    }),
    z.strictObject({
      kind: z.literal("recover"),
      targetPhysicalId: id,
      threatRemoval: z.enum(["destroy", "exile"]),
      recastToBattlefield: z.boolean(),
    }),
  ]),
});

export const sourceBoundSupportInputSchema = permissionTurnInputSchema.extend({
  schemaVersion: z.literal("SourceBoundTurnAccessModel@4"),
  supportScenarios: z.array(supportDeclarationSchema).min(1).max(8),
});

export type BoundTurnSupport = {
  binding: unknown;
  costs: string[];
  distinguished: Set<string>;
  paymentClasses?: Map<string, string[]>;
  checks: Map<string, (state: AccessWindowState, startupCosts: string[]) => boolean>;
  progress: Map<string, (state: AccessWindowState) => number>;
};

/** The same observed arrival/deployment state supplies the support card and all
 * payments. This declares one hypothetical threat, never its occurrence rate.
 * It does not infer the missing actions of a combo from a startup cost. */

export const SOURCE_TUTOR_OBSERVED_POLICY = Object.freeze({
  ...SOURCE_SUPPORT_OBSERVED_POLICY,
  version: "SourceObservedProgressPolicy@4",
  tutorChoices: "one-representative-per-current-class-and-observation-status",
  searchInformation: "remaining-library-membership-not-future-order",
  knownTopProgress: "visible-known-top-component-heuristic-only-not-achieved-hand-slot",
  paymentProgress: "held-tutor-and-declared-startup-colored-demand",
  targetPayment: "same-source-and-startup-mana-state",
});

export const SOURCE_TUTOR_SUPPORT_OBSERVED_POLICY = Object.freeze({
  ...SOURCE_TUTOR_OBSERVED_POLICY,
  version: "SourceObservedProgressPolicy@5",
  supportAcquisition:
    "declared-support-presence-before-payable-tutor-before-combined-payment-progress",
  optimality: "not-claimed",
});

export const sourceBoundTutorTurnInputSchema = permissionTurnInputSchema.extend({
  schemaVersion: z.literal("SourceBoundTurnAccessModel@5"),
  tutorSources: z.array(z.strictObject({ physicalId: id, definitionId: id })).max(100),
  supportScenarios: z.array(supportDeclarationSchema).min(1).max(8).optional(),
});

export const sourceBoundTutorV2TurnInputSchema = sourceBoundTutorTurnInputSchema.extend({
  schemaVersion: z.literal("SourceBoundTurnAccessModel@6"),
});

export const SOURCE_PERMANENT_TUTOR_OBSERVED_POLICY = Object.freeze({
  ...SOURCE_TUTOR_SUPPORT_OBSERVED_POLICY,
  version: "SourceObservedProgressPolicy@6",
  permanentSources: "paid-deployment-before-entry-or-fresh-activation",
  repeatableResources: "actual-colored-payment-and-physical-discard-each-use",
  choices: "pay-then-resolve-bound-singular-search",
  manaSaturationPrune: "disabled-with-repeatable-tutors",
  commanderCasts: "explicit-fresh-deck-zero-then-actual-command-zone-increments",
});

export const sourceBoundPermanentTutorInputSchema = sourceBoundTutorV2TurnInputSchema.extend({
  schemaVersion: z.literal("SourceBoundTurnAccessModel@7"),
  permanentTutorSources: z.array(z.strictObject({ physicalId: id, definitionId: id })).max(100),
});

export const SOURCE_STARTING_FRAME_OBSERVED_POLICY = Object.freeze({
  ...SOURCE_PERMANENT_TUTOR_OBSERVED_POLICY,
  version: "SourceObservedProgressPolicy@7",
  startingFrames: COMBO_STARTING_FRAME_POLICY,
  physicalClasses: "oracle-distinguished-for-current-library-and-source-type-predicates",
  scope: "declared-actions-and-bound-source-starting-frame-not-full-route",
});

export const sourceBoundStartingFrameInputSchema = sourceBoundPermanentTutorInputSchema.extend({
  schemaVersion: z.literal("SourceBoundTurnAccessModel@8"),
  startingFrames: z
    .array(
      z.strictObject({ eventId: id, input: z.unknown(), program: comboReadinessProgramSchema }),
    )
    .min(1)
    .max(8),
});

export const SOURCE_STARTING_FRAME_V2_OBSERVED_POLICY = Object.freeze({
  ...SOURCE_STARTING_FRAME_OBSERVED_POLICY,
  version: "SourceObservedProgressPolicy@8",
  startupProgress: "remaining-startup-coverage-then-observed-battlefield-color-scarcity",
  chanceEquivalence: "source-predicate-classes@1-with-explicit-oracle-reference",
  optimality: "not-claimed",
});

export const sourceBoundStartingFrameV2InputSchema = sourceBoundStartingFrameInputSchema.extend({
  schemaVersion: z.literal("SourceBoundTurnAccessModel@9"),
  startingFrames: z.array(sourceBoundStartingFrameInputSchema.shape.startingFrames.element).max(8),
  chanceEquivalence: z.enum(["source-predicate-classes@1", "oracle-classes@1"]),
});

export const PHYSICAL_RECOVERY_POLICY = Object.freeze({
  version: "BoundPhysicalRecoveryPolicy@1",
  operation: BOUND_SUPPORT_OPERATION_V3_POLICY,
  scope: "one-declared-removal-recovery-and-immediate-restart",
  identity: "declared-physical-source-and-removed-target",
  payments: "initial-startup-then-source-and-recast-then-restart",
  control: "zone-change-resets-entry-and-control-history",
  maximumStates: 256,
  rules: ["302.6", "702.10c", "400.7", "601.2h", "608.2b", "701.8a", "701.13a", "903.9a"],
});

export type PhysicalRecoveryOptions = Omit<
  Parameters<typeof createBoundManaExecutor>[0],
  "basic"
> & {
  declaration: unknown;
  population: AccessWindowState["cards"];
  additionalTutorPolicy?: "BoundAdditionalTutorPolicy@1";
};
/** Refine the existing source operation into physical transitions; no card is
 * supplied, substituted or relocated merely because an Oracle count matches. */

export const PHYSICAL_COMPONENT_RECOVERY_POLICY = Object.freeze({
  ...PHYSICAL_RECOVERY_POLICY,
  version: "BoundPhysicalRecoveryPolicy@2",
  components: BOUND_COMPONENT_DEPLOYMENT_POLICY,
  rules: [
    ...new Set([...PHYSICAL_RECOVERY_POLICY.rules, ...BOUND_COMPONENT_DEPLOYMENT_POLICY.rules]),
  ],
});

export const SOURCE_PHYSICAL_RECOVERY_OBSERVED_POLICY = Object.freeze({
  ...SOURCE_STARTING_FRAME_V2_OBSERVED_POLICY,
  version: "SourceObservedProgressPolicy@9",
  physicalRecovery: PHYSICAL_RECOVERY_POLICY,
  restart: "recheck-bound-source-frame-after-actual-restoration",
});

export const sourceBoundPhysicalRecoveryInputSchema = sourceBoundStartingFrameV2InputSchema.extend({
  schemaVersion: z.literal("SourceBoundTurnAccessModel@10"),
  recoveryModel: z.literal("physical-bound-restoration@1"),
});

export const PHYSICAL_SUPPORT_POLICY = Object.freeze({
  version: "BoundPhysicalSupportPolicy@1",
  scope: "one-declared-response-after-startup-with-remaining-components",
  operation: BOUND_SUPPORT_OPERATION_V3_POLICY,
  payments: "physical-source-and-each-hand-payment-object",
  readiness: "post-payment-distinct-physical-slots-and-source-frame-without-repaying-startup",
  chanceEquivalence: "preserve-bound-hand-payment-eligibility-and-commander-role",
  battlefield: "closed-supported-lifecycle-bodies-only",
  maximumStates: 256,
  rules: ["601.2h", "302.6", "608.2b"],
});

export const PHYSICAL_COMPONENT_SUPPORT_POLICY = Object.freeze({
  ...PHYSICAL_SUPPORT_POLICY,
  version: "BoundPhysicalSupportPolicy@2",
  components: BOUND_COMPONENT_DEPLOYMENT_POLICY,
  rules: [
    ...new Set([...PHYSICAL_SUPPORT_POLICY.rules, ...BOUND_COMPONENT_DEPLOYMENT_POLICY.rules]),
  ],
});

/** Deploy a declared component using its complete inactive lifecycle. This
 * does not activate it, resolve a route, or infer how this state was reached. */

export const BOUND_COMPONENT_EXECUTION_POLICY = Object.freeze({
  ...BOUND_COMPONENT_DEPLOYMENT_POLICY,
  version: "BoundComponentExecutionPolicy@1",
  companionScope: "bound-complete-program-hashes-and-current-face",
  declarations: "immutable-after-preparation",
});

export const SOURCE_PHYSICAL_SUPPORT_OBSERVED_POLICY = Object.freeze({
  ...SOURCE_PHYSICAL_RECOVERY_OBSERVED_POLICY,
  version: "SourceObservedProgressPolicy@10",
  physicalSupport: PHYSICAL_SUPPORT_POLICY,
  remainingFrame: COMBO_REMAINING_FRAME_POLICY,
});

export const sourceBoundPhysicalSupportInputSchema = sourceBoundPhysicalRecoveryInputSchema.extend({
  schemaVersion: z.literal("SourceBoundTurnAccessModel@11"),
  sharedSupportModel: z.literal("physical-cost-objects@1"),
});

export const SOURCE_COMPONENT_OBSERVED_POLICY = Object.freeze({
  ...SOURCE_PHYSICAL_SUPPORT_OBSERVED_POLICY,
  version: "SourceObservedProgressPolicy@11",
  components: BOUND_COMPONENT_DEPLOYMENT_POLICY,
  deploymentProgress:
    "actual-component-deployment-current-payment-and-observed-payable-production-for-cast-plus-startup",
  progressBounds: "colorwise-potential-is-a-heuristic-not-a-joint-payment-witness",
  scope: "declared-inactive-component-deployments-without-threat-support",
});

export const sourceBoundComponentInputSchema = sourceBoundPhysicalSupportInputSchema.extend({
  schemaVersion: z.literal("SourceBoundTurnAccessModel@12"),
  componentModel: z.literal("source-bound-inactive-bodies@1"),
  componentSources: z.array(z.strictObject({ physicalId: id, faceIndex: count })).max(100),
});

export const SOURCE_COMPONENT_SUPPORT_OBSERVED_POLICY = Object.freeze({
  ...SOURCE_COMPONENT_OBSERVED_POLICY,
  version: "SourceObservedProgressPolicy@12",
  execution: BOUND_COMPONENT_EXECUTION_POLICY,
  physicalSupport: PHYSICAL_COMPONENT_SUPPORT_POLICY,
  physicalRecovery: PHYSICAL_COMPONENT_RECOVERY_POLICY,
  scope: "declared-component-deployments-and-physical-single-threat-support",
});

export const sourceBoundComponentSupportInputSchema = sourceBoundComponentInputSchema.extend({
  schemaVersion: z.literal("SourceBoundTurnAccessModel@13"),
  componentModel: z.literal("source-bound-inactive-bodies@2"),
  componentSupportModel: z.literal("source-bound-components-with-physical-support@1"),
});

export type PhysicalSupportOptions = PhysicalRecoveryOptions & { event: unknown };
/** Count operations supply effect grammar, while this layer supplies exact
 * physical payment choices. A spent copy never remains a required component. */

export const SOURCE_COMPONENT_TUTOR_V2_OBSERVED_POLICY = Object.freeze({
  ...SOURCE_COMPONENT_SUPPORT_OBSERVED_POLICY,
  version: "SourceObservedProgressPolicy@13",
  permanentTutorPolicy: BOUND_PERMANENT_TUTOR_V2_POLICY,
});

export const sourceBoundComponentTutorV2InputSchema = sourceBoundComponentSupportInputSchema.extend(
  {
    schemaVersion: z.literal("SourceBoundTurnAccessModel@14"),
    permanentTutorPolicy: z.literal("BoundPermanentTutorPolicy@2"),
  },
);

export const SOURCE_DYNAMIC_TUTOR_OBSERVED_POLICY = Object.freeze({
  ...SOURCE_COMPONENT_TUTOR_V2_OBSERVED_POLICY,
  version: "SourceObservedProgressPolicy@14",
  dynamicTutorPolicy: BOUND_DYNAMIC_TUTOR_EXECUTION_POLICY,
  proposals: DYNAMIC_TUTOR_PROPOSAL_POLICY,
  priority: "bound-goal-then-dynamic-potential-and-current-payment-then-existing-progress",
});

export const sourceBoundDynamicTutorInputSchema = sourceBoundComponentTutorV2InputSchema.extend({
  schemaVersion: z.literal("SourceBoundTurnAccessModel@15"),
  dynamicTutorPolicy: z.literal("BoundDynamicTutorExecutionPolicy@1"),
  dynamicTutorSources: z.array(z.strictObject({ physicalId: id, definitionId: id })).max(100),
  chanceEquivalence: z.literal("oracle-classes@1"),
  supportScenarios: z.array(supportDeclarationSchema).max(8).optional(),
});

export const SOURCE_RANKED_DYNAMIC_TUTOR_OBSERVED_POLICY = Object.freeze({
  ...SOURCE_DYNAMIC_TUTOR_OBSERVED_POLICY,
  version: "SourceObservedProgressPolicy@15",
  policyEvaluation: "deferred-observed-ranking@1",
  ranking: "same-terminal-reward-and-current-observed-frame-rank-without-successor-expansion",
  capacity: "all-selected-node-actions-use-declared-edge-and-compiler-budgets-no-truncation",
});

export const sourceBoundRankedDynamicTutorInputSchema = sourceBoundDynamicTutorInputSchema.extend({
  schemaVersion: z.literal("SourceBoundTurnAccessModel@16"),
  policyEvaluation: z.literal("deferred-observed-ranking@1"),
});

export const SOURCE_DEMANDED_DYNAMIC_TUTOR_OBSERVED_POLICY = Object.freeze({
  ...SOURCE_RANKED_DYNAMIC_TUTOR_OBSERVED_POLICY,
  version: "SourceObservedProgressPolicy@16",
  permissionGrantPolicy: RESOURCE_PERMISSION_SHARED_GRANT_POLICY,
  policyEvaluation: "sampled-chance-demand@1",
  chance: "declare-all-weighted-outcomes-realize-only-demanded-successor",
  chanceMass: "same-without-replacement-physical-class-counts",
  capacity: "declared-and-realized-outcomes-both-counted-no-truncation",
});

export const sourceBoundDemandedDynamicTutorInputSchema = sourceBoundDynamicTutorInputSchema.extend(
  {
    schemaVersion: z.literal("SourceBoundTurnAccessModel@17"),
    policyEvaluation: z.literal("sampled-chance-demand@1"),
    chanceEquivalence: z.enum(["oracle-classes@1", "source-predicate-classes@1"]),
  },
);

export const PHYSICAL_COMPONENT_ADDITIONAL_SUPPORT_POLICY = Object.freeze({
  ...PHYSICAL_COMPONENT_SUPPORT_POLICY,
  version: "BoundPhysicalSupportPolicy@3",
  lifecycle: "explicit-bound-dynamic-source-bodies",
});

export const PHYSICAL_COMPONENT_ADDITIONAL_RECOVERY_POLICY = Object.freeze({
  ...PHYSICAL_COMPONENT_RECOVERY_POLICY,
  version: "BoundPhysicalRecoveryPolicy@3",
  lifecycle: "explicit-bound-dynamic-source-bodies",
});

export const SOURCE_ADDITIONAL_TUTOR_OBSERVED_POLICY = Object.freeze({
  ...SOURCE_DEMANDED_DYNAMIC_TUTOR_OBSERVED_POLICY,
  version: "SourceObservedProgressPolicy@17",
  ordinaryTutorPolicy: BOUND_TUTOR_STATE_V3_POLICY,
  additionalTutorPolicy: BOUND_ADDITIONAL_TUTOR_POLICY,
  physicalSupport: PHYSICAL_COMPONENT_ADDITIONAL_SUPPORT_POLICY,
  physicalRecovery: PHYSICAL_COMPONENT_ADDITIONAL_RECOVERY_POLICY,
  paymentProgress:
    "pending-extra-source-plus-known-needed-creature-deployment-under-current-or-potential-resources",
  physicalSlotBounds: "retain-zero-unmatchable-events-but-exclude-from-action-progress",
  choices: "all-bound-physical-sacrifices-and-library-targets-with-shared-state",
});

export const sourceBoundAdditionalTutorInputSchema =
  sourceBoundDemandedDynamicTutorInputSchema.extend({
    schemaVersion: z.literal("SourceBoundTurnAccessModel@18"),
    ordinaryTutorPolicy: z.literal("BoundTutorStatePolicy@3"),
    additionalTutorPolicy: z.literal("BoundAdditionalTutorPolicy@1"),
    additionalTutorSources: z.array(z.strictObject({ physicalId: id, definitionId: id })).max(100),
  });

export const SOURCE_SELECTION_OBSERVED_POLICY = Object.freeze({
  ...SOURCE_ADDITIONAL_TUTOR_OBSERVED_POLICY,
  version: "SourceObservedProgressPolicy@18",
  selectionAccess: BOUND_SELECTION_ACCESS_POLICY,
  libraryKnowledge: "ordered-known-top-and-bottom-with-unordered-middle",
  selectionProgress: "observed-component-prefix-then-known-obstacle-distance-not-achieved-slot",
  selectionChoices: "all-legal-observed-orderings-with-explicit-capacity",
  shuffle: "invalidate-both-position-bounds-on-every-declared-library-shuffle",
});

export const sourceBoundSelectionInputSchema = sourceBoundAdditionalTutorInputSchema.extend({
  schemaVersion: z.literal("SourceBoundTurnAccessModel@19"),
  selectionAccessPolicy: z.literal("BoundSelectionAccessPolicy@1"),
  selectionSources: z.array(z.strictObject({ physicalId: id, definitionId: id })).max(100),
});

export const SOURCE_MODAL_SELECTION_OBSERVED_POLICY = Object.freeze({
  ...SOURCE_SELECTION_OBSERVED_POLICY,
  version: "SourceObservedProgressPolicy@19",
  selectionAccess: BOUND_MODAL_SELECTION_POLICY,
  modalCasting:
    "choose-distinct-bound-access-and-up-to-graveyard-pair-with-zero-targets-before-observation",
  chosenX:
    "enumerate-affordable-X-up-to-library-size-no-gain-above-size-for-zero-target-access-policy",
  castingPriority: "preserve-current-objective-payment-then-maximize-X-before-existing-progress",
  modalPartitions:
    "four-deduplicated-observed-proposals-original-target-and-resource-priority-positive-only-and-all-bottom",
  fixedPartitions: "preceding-complete-fixed-grammar-choices-preserved",
  optimality: "declared-observed-policy-not-global-optimum",
});

export const sourceBoundModalSelectionInputSchema = sourceBoundSelectionInputSchema.extend({
  schemaVersion: z.literal("SourceBoundTurnAccessModel@20"),
  selectionAccessPolicy: z.literal("BoundSelectionAccessPolicy@2"),
});

export const SOURCE_SCHEDULED_DRAW_OBSERVED_POLICY = Object.freeze({
  ...SOURCE_MODAL_SELECTION_OBSERVED_POLICY,
  version: "SourceObservedProgressPolicy@20",
  scheduledDraw: BOUND_SCHEDULED_DRAW_POLICY,
  phaseOrder: "untap-upkeep-natural-draw-draw-step-trigger-first-main-trigger-main-actions-cleanup",
  drawHistory: "actual-this-turn-draws-never-searches-or-opening-hand",
  optionalDraw: "choose-before-new-observations-and-avoid-known-failed-draws",
  retention:
    "up-to-three-observed-card-pairs-with-all-two-card-pay-return-assignments-and-return-orders",
  priority:
    "survive-remaining-mandatory-start-stages-then-retain-required-physical-slots-then-life",
  deployment: "future-ordinary-stage-capacity-before-current-payment-progress",
  optimality: "fixed-observed-main-actions-policy-not-global-optimum",
});

export const sourceBoundScheduledDrawInputSchema = sourceBoundModalSelectionInputSchema.extend({
  schemaVersion: z.literal("SourceBoundTurnAccessModel@21"),
  scheduledDrawPolicy: z.literal("BoundScheduledDrawPolicy@1"),
  scheduledSources: z.array(z.strictObject({ physicalId: id, definitionId: id })).max(100),
});

export const SOURCE_ATTACHMENT_DRAW_OBSERVED_POLICY = Object.freeze({
  ...SOURCE_SCHEDULED_DRAW_OBSERVED_POLICY,
  version: "SourceObservedProgressPolicy@21",
  attachmentDraw: BOUND_ATTACHMENT_DRAW_POLICY,
  sourceDeployment: "shared-real-payment-with-body-readiness",
  fuel: "actual-owned-supported-mana-creature-removed-before-drawing",
  activation: "prefer-payable-nonlethal-bound-equip-death-over-waiting-after-achieved-events",
  characteristics: "printed-numeric-toughness-and-bound-equipment-only-no-unmodeled-modifiers",
  optimality: "fixed-observed-policy-not-global-optimum",
});

export const sourceBoundAttachmentDrawInputSchema = sourceBoundScheduledDrawInputSchema.extend({
  schemaVersion: z.literal("SourceBoundTurnAccessModel@22"),
  attachmentDrawPolicy: z.literal("BoundAttachmentDrawPolicy@1"),
  attachmentSources: z.array(z.strictObject({ physicalId: id, definitionId: id })).max(100),
});

export const SOURCE_EQUIPMENT_PROTECTION_OBSERVED_POLICY = Object.freeze({
  ...SOURCE_ATTACHMENT_DRAW_OBSERVED_POLICY,
  version: "SourceObservedProgressPolicy@22",
  stackObservation:
    "validate-exact-registered-pending-selection-receipts-without-turning-stack-cards-into-held-resources",
  targetedCounterProtection: BOUND_TARGETED_COUNTER_PROTECTION_POLICY,
  equipmentProtection: BOUND_EQUIPMENT_PROTECTION_POLICY,
  preparation: "paid-before-declared-single-target-threat",
  cycleElimination:
    "do-not-revisit-identical-observed-equipment-preparation-state-with-no-triggered-reward",
  scope: "physical-startup-frame-target-legality-not-future-route-execution",
});

export const sourceBoundEquipmentProtectionInputSchema =
  sourceBoundAttachmentDrawInputSchema.extend({
    schemaVersion: z.literal("SourceBoundTurnAccessModel@23"),
    equipmentProtectionPolicy: z.literal("BoundEquipmentProtectionPolicy@1"),
    equipmentProtectionSources: z
      .array(z.strictObject({ physicalId: id, definitionId: id }))
      .max(100),
  });

export const PHYSICAL_COMPONENT_EQUIPMENT_SUPPORT_POLICY = Object.freeze({
  ...PHYSICAL_COMPONENT_ADDITIONAL_SUPPORT_POLICY,
  version: "BoundPhysicalSupportPolicy@4",
  equipmentProtection: BOUND_EQUIPMENT_PROTECTION_POLICY,
  targetedCounterProtection: BOUND_TARGETED_COUNTER_PROTECTION_POLICY,
  rules: [
    ...new Set([
      ...PHYSICAL_COMPONENT_ADDITIONAL_SUPPORT_POLICY.rules,
      ...BOUND_TARGETED_COUNTER_PROTECTION_POLICY.rules,
    ]),
  ],
  controllerTargeting: "check-before-paying-targeted-protection",
});

export const SOURCE_TOP_SELECTION_OBSERVED_POLICY = Object.freeze({
  ...SOURCE_EQUIPMENT_PROTECTION_OBSERVED_POLICY,
  version: "SourceObservedProgressPolicy@23",
  topSelection: TOP_SELECTION_POLICY,
  selectionOutcome: "move-selected-to-hand-not-a-draw",
  selectionChoices: "complete-subsets-and-remainder-orders-before-capacity-failure",
});

export const sourceBoundTopSelectionInputSchema = sourceBoundEquipmentProtectionInputSchema.extend({
  schemaVersion: z.literal("SourceBoundTurnAccessModel@24"),
  topSelectionPolicy: z.literal("BoundTopSelectionPolicy@1"),
  topSelectionSources: z.array(z.strictObject({ physicalId: id, definitionId: id })).max(100),
});
