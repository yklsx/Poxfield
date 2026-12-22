import {
  compileBoundTopSelection,
  createBoundTopSelectionExecutor,
  enumerateTopSelectionChoices,
  TOP_SELECTION_POLICY,
  type TopSelectionState,
  type BoundTopSelectionProgram,
} from "./top-selection-access";
import {
  compileBoundTargetedCounterProtection,
  executeBoundTargetedCounterProtection,
  BOUND_TARGETED_COUNTER_PROTECTION_POLICY,
} from "./targeted-counter-protection";
import {
  createBoundEquipmentProtectionExecutor,
  compileBoundEquipmentProtectionProgram,
  BOUND_EQUIPMENT_PROTECTION_POLICY,
  type BoundEquipmentProtectionProgram,
  type EquipmentProtectionState,
} from "./equipment-protection";
import {
  compileBoundAttachmentDrawProgram,
  createBoundAttachmentDrawExecutor,
  BOUND_ATTACHMENT_DRAW_POLICY,
  type BoundAttachmentDrawProgram,
  type AttachmentDrawState,
} from "./attachment-draw-access";
import {
  compileBoundScheduledDrawProgram,
  createBoundScheduledDrawExecutor,
  BOUND_SCHEDULED_DRAW_POLICY,
  type BoundScheduledDrawProgram,
  type ScheduledDrawState,
  type ScheduledDrawStage,
} from "./scheduled-draw-access";
import {
  compileBoundSelectionAccessProgramV2,
  createBoundSelectionAccessExecutorV2,
  enumerateDeclaredModalSelectionChoices,
  BOUND_MODAL_SELECTION_POLICY,
  type AnySelectionProgram,
  type ModalSelectionChoice,
  type ModalSelectionState,
} from "./modal-selection-access";
import {
  compileBoundSelectionAccessProgram,
  createBoundSelectionAccessExecutor,
  selectionLibraryView,
  normalizeSelectionLibraryKnowledge,
  resetSelectionLibraryKnowledge,
  enumerateBoundSelectionChoices,
  BOUND_SELECTION_ACCESS_POLICY,
  type BoundSelectionAccessProgram,
  type SelectionAccessState,
} from "./selection-access";
import {
  compileBoundAdditionalCostTutorProgram,
  createBoundAdditionalCostTutorExecutor,
  BOUND_ADDITIONAL_TUTOR_POLICY,
} from "./additional-cost-tutor";
import {
  compileBoundTutorProgramV3,
  createBoundTutorExecutorV3,
  BOUND_TUTOR_STATE_V3_POLICY,
} from "./access-window";
import {
  executeResourceAccessGrantV2,
  RESOURCE_PERMISSION_SHARED_GRANT_POLICY,
} from "./resource-permission-window";
export {
  createBoundEquipmentProtectionExecutor,
  compileBoundEquipmentProtectionProgram,
} from "./equipment-protection";
import {
  executeBoundSupportUseV3,
  BOUND_SUPPORT_OPERATION_V3_POLICY,
} from "../kernel/plan-window-state";
import {
  createDynamicTutorPlanner,
  reconcileDynamicTutorState,
  getDynamicTutorCharacteristics,
  compileBoundDynamicTutorProgram,
  compileBoundDynamicTutorEntryProgram,
  BOUND_DYNAMIC_TUTOR_EXECUTION_POLICY,
  DYNAMIC_TUTOR_PROPOSAL_POLICY,
  type DynamicTutorState,
} from "./dynamic-tutor";
import { compileBoundComponentProgram, BOUND_COMPONENT_DEPLOYMENT_POLICY } from "./access-window";
import {
  compileBoundPermanentTutorProgram,
  compileBoundPermanentTutorProgramV2,
  createBoundPermanentTutorExecutor,
  createBoundPermanentTutorExecutorV2,
  BOUND_PERMANENT_TUTOR_POLICY,
  BOUND_PERMANENT_TUTOR_V2_POLICY,
  validatePhysicalAccessState,
  type PermanentTutorState,
} from "./access-window";
import { resolveAndVerifyPinnedRules } from "@/modules/data-foundation/semantics/compact-rules-reference";
import {
  createComboStartingFrameExecutor,
  COMBO_STARTING_FRAME_POLICY,
  COMBO_REMAINING_FRAME_POLICY,
  type ComboReadinessInput,
} from "./combo-readiness";
import { comboReadinessProgramSchema } from "./combo-readiness-contracts";
import {
  createBoundTutorExecutorV2,
  compileBoundTutorProgramV2,
  executeBoundTutorUseV2,
  BOUND_TUTOR_STATE_V2_POLICY,
  compileBoundTutorProgram,
  executeBoundTutorUse,
  BOUND_TUTOR_STATE_POLICY,
} from "./access-window";
import {
  executeBoundSupportUse,
  compileWindowPaymentProgress,
  WINDOW_STATE_POLICY,
  type PlanWindowState,
} from "../kernel/plan-window-state";
import { z } from "zod";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { solveSourceBoundDecision } from "@/lib/analysis-feasibility/finite-decision";
import {
  compileBoundAccessProgram,
  executeBoundAccessSequence,
  matchesAccessHandChoice,
  type AccessWindowState,
} from "./access-window";
import {
  compileWindowPaymentCheck,
  payWindowCosts,
  validateWindowCostExpressions,
  windowManaPaymentLowerBound,
} from "../kernel/plan-window-state";
import { createBoundManaExecutor, type ManaWindowState } from "./mana-window";
import {
  INTEGER_RESOURCE_FRONTIER_POLICY,
  maximalIntegerResourceIndices,
} from "../kernel/resource-frontier";
import { evaluateSeededPolicy, type PolicyModelNode } from "../kernel/seeded-policy-evaluation";
import {
  compileResourceAccessGrantProgram,
  executeResourceAccessGrant,
  RESOURCE_PERMISSION_PAYMENT_SEQUENCE_POLICY,
} from "./resource-permission-window";

const id = z.string().min(1).max(160),
  count = z.number().int().nonnegative().safe();
const ids = z.array(id).max(100);
const zones = ["hand", "library", "battlefield", "graveyard", "exile", "command"] as const;
const inputSchema = z.strictObject({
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
type Basic = Parameters<typeof compileBoundAccessProgram>[0];
type Input = z.infer<typeof inputSchema>;
type OrdinaryAccessProgram = Extract<
  ReturnType<typeof compileBoundAccessProgram>,
  { supported: true }
>["program"];
type Program = OrdinaryAccessProgram | AnySelectionProgram;
type PermissionProgram = Extract<
  ReturnType<typeof compileResourceAccessGrantProgram>,
  { supported: true }
>["program"];
type PermissionWindow = {
  grant: ReturnType<typeof executeResourceAccessGrant>["transitions"][number]["grant"];
  expiresTurn: number;
  consumedPhysicalIds: string[];
};
type PermissionState = AccessWindowState & {
  permissionWindows?: PermissionWindow[];
  permissionUseCounts?: Record<string, number>;
};
type Node =
  | { id: string; kind: "terminal"; achievedRouteIds: string[] }
  | { id: string; kind: "chance"; outcomes: Array<{ target: string; weight: number }> }
  | { id: string; kind: "decision"; actions: Array<{ actionId: string; target: string }> };
type Action =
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
type TutorProgram = Extract<
  ReturnType<typeof compileBoundTutorProgram>,
  { supported: true }
>["program"];
type PermanentTutorProgram = Extract<
  ReturnType<typeof compileBoundPermanentTutorProgram>,
  { supported: true }
>["program"];
type AdditionalTutorContext = {
  programs: Map<
    string,
    Extract<
      ReturnType<typeof compileBoundAdditionalCostTutorProgram>,
      { supported: true }
    >["program"]
  >;
};
type ScheduledContext = {
  programs: Map<string, BoundScheduledDrawProgram>;
  executor: ReturnType<typeof createBoundScheduledDrawExecutor>;
};
type ScheduledClockState = ScheduledDrawState & {
  scheduledPhase?: {
    stage: ScheduledDrawStage | "natural-draw" | "main";
    pending: string[];
    naturalDue: number;
  };
};
type DynamicPlannerContext = ReturnType<typeof createDynamicTutorPlanner> & {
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
type ComponentContext = {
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
type StartingFrameContext = {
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
type PermanentTutorContext = {
  policyVersion?: 2;
  programs: Map<string, PermanentTutorProgram>;
  executor: ReturnType<typeof createBoundPermanentTutorExecutor>;
  refs: Array<{ oracleId: string; definitionId: string }>;
  startingFrames?: StartingFrameContext;
};
type ManaProgram = Extract<
  ReturnType<ReturnType<typeof createBoundManaExecutor>["compile"]>,
  { supported: true }
>["program"];
type TurnContext = {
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
type PermissionTurn = {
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
const MANA_COLORS = ["W", "U", "B", "R", "G", "C"] as const;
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
type CompilerCapacityDiagnostic = {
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
function fail(message: string): never {
  throw new SourceBoundAccessError(message);
}
function unique(values: readonly string[], label: string) {
  if (new Set(values).size !== values.length) fail("Duplicate " + label);
}
function copy(state: AccessWindowState): AccessWindowState {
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
export function compileSourceBoundAccess(basic: Basic, raw: unknown) {
  const parsed = inputSchema.safeParse(raw);
  if (!parsed.success) fail(parsed.error.message);
  return compileAccess(basic, parsed.data);
}
function manaBehavior(program: ManaProgram) {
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
function compileAccess(
  basic: Basic,
  input: Input,
  turn?: TurnContext & Partial<PermissionTurn> & { onCompilerSpend?: () => void },
  deferred = false,
) {
  const dynamics = turn?.permanentTutors?.startingFrames?.components?.dynamic,
    lazyRanking = Boolean(dynamics?.policyEvaluation),
    chanceDemand = dynamics?.policyEvaluation === "sampled-chance-demand@1",
    additional = dynamics?.additionalTutors,
    selection = dynamics?.selectionAccess,
    modal = selection?.modal === true,
    topSelection = dynamics?.topSelection,
    selectionPolicy = topSelection
      ? SOURCE_TOP_SELECTION_OBSERVED_POLICY
      : dynamics?.equipmentProtection
        ? SOURCE_EQUIPMENT_PROTECTION_OBSERVED_POLICY
        : dynamics?.attachmentDraw
          ? SOURCE_ATTACHMENT_DRAW_OBSERVED_POLICY
          : dynamics?.scheduledDraw
            ? SOURCE_SCHEDULED_DRAW_OBSERVED_POLICY
            : modal
              ? SOURCE_MODAL_SELECTION_OBSERVED_POLICY
              : SOURCE_SELECTION_OBSERVED_POLICY,
    scheduled = dynamics?.scheduledDraw,
    attachment = dynamics?.attachmentDraw,
    equipment = dynamics?.equipmentProtection,
    predicateDynamicIdentity =
      chanceDemand &&
      !dynamics?.programs.size &&
      !additional?.programs.size &&
      turn?.permanentTutors?.startingFrames?.classPolicy === "source-predicate-classes@1";
  executeBoundAccessSequence(basic, input.state, []); // Reuse physical population/resource validation.
  unique(
    input.sources.map((source) => source.physicalId),
    "source physical identities",
  );
  unique(
    input.events.map((event) => event.eventId),
    "event identities",
  );
  unique(input.objectiveEventIds, "objective identities");
  if (input.objectiveEventIds.some((event) => !input.events.some((item) => item.eventId === event)))
    fail("Unknown objective event");
  const cards = new Map(input.state.cards.map((card) => [card.physicalId, card.oracleId]));
  const facts = new Map(basic.cardFacts.map((fact) => [fact.oracleId, fact]));
  const additionalExecutor = additional
    ? createBoundAdditionalCostTutorExecutor(
        basic,
        [...additional.programs.values()].map((p) => ({
          oracleId: p.oracleId,
          definitionId: p.definitionId,
        })),
        {
          ...turn!.rules!,
          permanentTutorSources: turn!.permanentTutors!.refs,
          componentSources: turn!.permanentTutors!.startingFrames!.components!.refs,
        },
      )
    : null;
  if (input.knownTopCount > input.state.library.length)
    fail("Known top exceeds the declared library");
  for (const event of input.events)
    for (const slot of event.slots) {
      unique(slot.physicalIds, "slot physical identities");
      if (slot.physicalIds.some((id) => !cards.has(id))) fail("Unknown slot physical identity");
      slot.physicalIds.sort();
    }
  for (const event of input.events) event.slots.sort((a, b) => hash(a).localeCompare(hash(b)));
  const programs = new Map<string, Program>();
  for (const source of input.sources) {
    const oracleId = cards.get(source.physicalId);
    if (!oracleId) fail("Unknown source physical identity");
    const selected = selection?.programs.get(source.physicalId),
      compiled = selected
        ? { supported: true as const, program: selected }
        : compileBoundAccessProgram(basic, { oracleId, definitionId: source.definitionId });
    if (!compiled.supported) fail("Unsupported source program: " + compiled.reason);
    programs.set(source.physicalId, compiled.program);
  }
  // A conservative per-phase demand bound counts EVERY possible one-shot cast,
  // every finite source activation alternative, and every event payment. It is
  // an overestimate: no supported phase can spend more of any mana type. This
  // permits an exact dominance prune of tap-only actions that add no spendable
  // resource; it does not drop a sacrifice or a zone-changing action.
  const phaseDemand = { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 };
  const declaredCosts: string[] = [];
  if (turn) {
    const costs = [
      ...programs.values(),
      ...(turn.permissionSources ? [...turn.permissionSources.values()] : []),
    ].map((program) => program.printedManaCost);
    for (const program of turn.manaPrograms.values()) {
      if (program.deploymentCost) costs.push(program.deploymentCost);
      for (const mode of program.modes) costs.push(...mode.costStrings);
    }
    if (additional) costs.push(...[...additional.programs.values()].map((p) => p.printedManaCost));
    costs.push(
      ...[...turn.eventCosts.values()].flat(),
      ...(turn.support?.costs ?? []),
      ...[...(turn.tutorSources?.values() ?? [])].map((program) => program.printedManaCost),
    );
    if (turn.permanentTutors)
      for (const program of turn.permanentTutors.programs.values())
        costs.push(program.deploymentCost, ...program.activationManaCosts);
    if (turn.permanentTutors?.startingFrames?.components)
      for (const program of turn.permanentTutors.startingFrames.components.programs.values())
        costs.push(program.deploymentCost);
    if (attachment)
      costs.push(
        ...[...attachment.programs.values()].flatMap((p) => [
          p.printedManaCost,
          ...p.equipManaCost,
        ]),
      );
    if (equipment)
      costs.push(
        ...[...equipment.programs.values()].flatMap((p) => [p.deploymentCost, ...p.equipCosts]),
      );
    if (scheduled) costs.push(...[...scheduled.programs.values()].map((p) => p.printedManaCost));
    declaredCosts.push(...costs);
    if (dynamics)
      for (const program of dynamics.programs.values())
        declaredCosts.push(
          program.castingCost.replaceAll("{X}", "{0}"),
          ...(program.activationCost ? [program.activationCost] : []),
        );
    for (const cost of costs)
      for (const symbol of cost.match(/\{[^}]+\}/g) ?? []) {
        const terms = symbol.slice(1, -1).split("/");
        for (const color of Object.keys(phaseDemand) as Array<keyof typeof phaseDemand>) {
          phaseDemand[color] += Math.max(
            ...terms.map((term) => (/^\d+$/.test(term) ? Number(term) : term === color ? 1 : 0)),
          );
          if (!Number.isSafeInteger(phaseDemand[color])) fail("Turn demand arithmetic overflow");
        }
      }
  }
  if (dynamics) for (const color of MANA_COLORS) phaseDemand[color] = Number.MAX_SAFE_INTEGER;
  const distinguishingColors = new Set<string>();
  if (turn?.resourceEquivalence)
    for (const cost of declaredCosts)
      for (const symbol of cost.match(/\{[^}]+\}/g) ?? []) {
        for (const term of symbol.slice(1, -1).split("/"))
          if (MANA_COLORS.includes(term as (typeof MANA_COLORS)[number]))
            distinguishingColors.add(term);
      }
  const manaEquivalence = (pool: AccessWindowState["mana"]) => ({
    fixed: Object.fromEntries(
      MANA_COLORS.filter((color) => distinguishingColors.has(color)).map((color) => [
        color,
        pool[color],
      ]),
    ),
    genericOnly: MANA_COLORS.filter((color) => !distinguishingColors.has(color)).reduce(
      (sum, color) => sum + pool[color],
      0,
    ),
  });
  function currentPhaseDemand(state: AccessWindowState) {
    // A hand-cast access program can reveal additional spenders this phase.
    // Keep the global overestimate in that case. Otherwise no supported action
    // can bring a library card into reach before the mana pool empties.
    if (
      !turn?.resourceEquivalence ||
      turn?.permanentTutors?.startingFrames?.components ||
      [...programs.keys()].some((source) => state.hand.includes(source))
    )
      return phaseDemand;
    const costs: string[] = [];
    for (const [source, program] of turn.manaPrograms) {
      if (!state.hand.includes(source) && !state.battlefield.includes(source)) continue;
      if (state.hand.includes(source) && program.deploymentCost) costs.push(program.deploymentCost);
      for (const mode of program.modes) costs.push(...mode.costStrings);
    }
    const accessible = new Set([
      ...state.hand,
      ...state.battlefield,
      ...state.graveyard,
      ...state.command,
      ...state.exile,
    ]);
    for (const event of input.events)
      if (event.slots.every((slot) => slot.physicalIds.some((source) => accessible.has(source)))) {
        costs.push(...turn.eventCosts.get(event.eventId)!);
      }
    const demand = { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 };
    for (const cost of costs)
      for (const symbol of cost.match(/\{[^}]+\}/g) ?? []) {
        const terms = symbol.slice(1, -1).split("/");
        for (const color of MANA_COLORS)
          demand[color] += Math.max(
            ...terms.map((term) => (/^\d+$/.test(term) ? Number(term) : term === color ? 1 : 0)),
          );
      }
    return demand;
  }
  const behavior = (program: ManaProgram) => {
    const result = manaBehavior(program);
    return turn?.resourceEquivalence
      ? {
          ...result,
          modes: result.modes.map((mode) => ({
            ...mode,
            production: [
              ...new Map(
                mode.production.map((pool) => [hash(manaEquivalence(pool)), manaEquivalence(pool)]),
              ).values(),
            ].sort((a, b) => hash(a).localeCompare(hash(b))),
          })),
        }
      : result;
  };
  const impossibleEvents = new Set<string>();
  if (turn?.resourceEquivalence) {
    // Overestimate every color that can ever be produced. Ignoring deployment
    // costs makes this conservative: absence still proves impossibility.
    const possible = new Set(MANA_COLORS.filter((color) => input.state.mana[color] > 0));
    for (const program of turn.manaPrograms.values())
      for (const mode of program.modes)
        for (const pool of mode.production) {
          for (const color of MANA_COLORS) if (pool[color] > 0) possible.add(color);
        }
    for (const [event, costs] of turn.eventCosts) {
      if (
        costs.some((cost) =>
          (cost.match(/\{[^}]+\}/g) ?? []).some((symbol) =>
            symbol
              .slice(1, -1)
              .split("/")
              .every((term) => {
                if (term === "P") return false;
                if (/^\d+$/.test(term)) return Number(term) > 0 && !possible.size;
                return (
                  MANA_COLORS.includes(term as (typeof MANA_COLORS)[number]) &&
                  !possible.has(term as (typeof MANA_COLORS)[number])
                );
              }),
          ),
        )
      )
        impossibleEvents.add(event);
    }
  }
  input.sources.sort((a, b) => a.physicalId.localeCompare(b.physicalId));
  input.events.sort((a, b) => a.eventId.localeCompare(b.eventId));
  input.objectiveEventIds.sort();
  const interchangeableRewards =
    new Set(
      input.events.map((event) =>
        hash({ slots: event.slots, costs: turn?.eventCosts.get(event.eventId) }),
      ),
    ).size === 1;
  input.state.cards.sort((a, b) => a.physicalId.localeCompare(b.physicalId));
  for (const zone of zones.filter((zone) => zone !== "library")) input.state[zone].sort();
  input.state.knownPhysicalIds = [
    ...new Set([
      ...input.state.knownPhysicalIds,
      ...input.state.hand,
      ...input.state.battlefield,
      ...input.state.graveyard,
      ...input.state.library.slice(0, input.knownTopCount),
      ...(turn?.resourceEquivalence ? input.state.command : []),
    ]),
  ].sort();
  const initialKnown = new Set(input.state.knownPhysicalIds);
  const selectors = input.sources.flatMap((source) =>
    programs.get(source.physicalId)!.instructions.flatMap((step) =>
      "selector" in step && step.selector
        ? [
            {
              selector: step.selector,
              sourceOracleId: programs.get(source.physicalId)!.source.oracleId,
              sourcePhysicalId: source.physicalId,
            },
          ]
        : [],
    ),
  );
  const zoneRiskProfiles = new Map(
    basic.intrinsicCapabilities.cards.map((card) => [
      card.oracleId,
      card.profile.abilities.some(
        (a) =>
          (a.kind === "static" || a.kind === "triggered") &&
          a.functionScope.kind === "zones" &&
          a.functionScope.zones.some((z) => z !== "battlefield" && z !== "stack"),
      )
        ? card.profileHash
        : null,
    ]),
  );
  const classes = new Map<string, string>();
  for (const [physicalId, oracleId] of cards) {
    const matches = selectors.map(({ selector, sourceOracleId, sourcePhysicalId }) => {
      const match = matchesAccessHandChoice(selector, facts.get(oracleId)!, {
        sourceOracleId,
        sourcePhysicalId,
        targetPhysicalId: physicalId,
      });
      if (match === null) fail("Unsupported hand selector in the declared population");
      return match;
    });
    // Equality of this signature is a bisimulation for the supported program:
    // same event membership, future source identity, selectors and prior observation.
    classes.set(
      physicalId,
      hash({
        source: programs.has(physicalId) ? physicalId : null,
        ...(attachment
          ? { attachmentSource: attachment.programs.has(physicalId) ? physicalId : null }
          : {}),
        ...(scheduled
          ? { scheduledSource: scheduled.programs.has(physicalId) ? physicalId : null }
          : {}),
        ...(dynamics
          ? {
              ...(predicateDynamicIdentity
                ? { outsideBattlefieldProfile: zoneRiskProfiles.get(oracleId) }
                : { dynamicOracleId: oracleId }),
              dynamicTutorSource: dynamics.programs.has(physicalId) ? physicalId : null,
              ...(additional
                ? { additionalTutorSource: additional.programs.has(physicalId) ? physicalId : null }
                : {}),
            }
          : {}),
        ...(turn?.permanentTutors?.startingFrames
          ? turn.permanentTutors.startingFrames.classPolicy === "source-predicate-classes@1"
            ? {
                startingFramePredicates: {
                  repeatedName: turn.permanentTutors.startingFrames.repeatedNames!.has(
                    facts.get(oracleId)!.faces.find((face) => face.faceIndex === 0)?.name ??
                      facts.get(oracleId)!.name,
                  )
                    ? (facts.get(oracleId)!.faces.find((face) => face.faceIndex === 0)?.name ??
                      facts.get(oracleId)!.name)
                    : null,
                  faceTypes: facts
                    .get(oracleId)!
                    .faces.map((face) =>
                      turn.permanentTutors!.startingFrames!.countTypes!.map((type) =>
                        face.cardTypes.includes(type),
                      ),
                    ),
                },
              }
            : { startingFrameOracleId: oracleId }
          : {}),
        slots: input.events.flatMap((event) =>
          event.slots.map((slot) => slot.physicalIds.includes(physicalId)),
        ),
        matches,
        initiallyKnown: initialKnown.has(physicalId),
        ...(equipment?.programs.has(physicalId) ? { equipmentPhysicalSource: physicalId } : {}),
        ...(turn?.support?.distinguished.has(physicalId) ? { supportPhysicalId: physicalId } : {}),
        ...(turn?.support?.paymentClasses
          ? { supportPaymentEligibility: turn.support.paymentClasses.get(physicalId) }
          : {}),
        ...(turn?.permanentTutors?.startingFrames?.components
          ? {
              componentSource: turn.permanentTutors.startingFrames.components.programs.has(
                physicalId,
              )
                ? physicalId
                : null,
            }
          : {}),
        ...(turn?.tutorSources
          ? {
              tutorSource: turn.tutorSources.has(physicalId) ? physicalId : null,
              tutorEligibility: [...turn.tutorSources.values()].map((program) =>
                program.candidateOracleIds.includes(oracleId),
              ),
            }
          : {}),
        ...(turn?.permanentTutors
          ? {
              permanentTutorSource: turn.permanentTutors.programs.has(physicalId)
                ? physicalId
                : null,
              permanentTutorTargets: [...turn.permanentTutors.programs.values()].map((program) =>
                program.candidateOracleIds.includes(oracleId),
              ),
              permanentTutorDiscard: [...turn.permanentTutors.programs.values()].map((program) =>
                program.discardCandidates.includes(oracleId),
              ),
            }
          : {}),
        ...(turn
          ? {
              manaBehavior: turn.manaPrograms.has(physicalId)
                ? behavior(turn.manaPrograms.get(physicalId)!)
                : null,
            }
          : {}),
      }),
    );
    // The sampling kernel keeps physical mana sources distinct. No alias-witness
    // quotient is needed to avoid enumerating the outer chance tree.
    if (
      deferred &&
      (turn?.manaPrograms.has(physicalId) || turn?.permissionSources?.has(physicalId))
    )
      classes.set(physicalId, hash({ physicalId, behavior: classes.get(physicalId) }));
  }
  const histogram = (values: readonly string[]) => {
    const result: Record<string, number> = {};
    for (const id of values) result[classes.get(id)!] = (result[classes.get(id)!] ?? 0) + 1;
    return result;
  };
  function characteristicStack(state: AccessWindowState): string[] | undefined {
    if (!equipment) return undefined;
    const located = new Set(zones.flatMap((z) => state[z])),
      missing = state.cards.filter((c) => !located.has(c.physicalId)).map((c) => c.physicalId);
    if (!missing.length) return undefined;
    const receipts = {
      ...(state as SelectionAccessState).selectionUseReceipts,
      ...(state as ModalSelectionState).modalSelectionReceipts,
      ...(state as TopSelectionState).topSelectionReceipts,
    };
    for (const physicalId of missing) {
      const p = selection?.programs.get(physicalId) ?? topSelection?.programs.get(physicalId),
        receipt = receipts[physicalId];
      if (
        !p ||
        !receipt ||
        receipt.physicalId !== physicalId ||
        receipt.programHash !== p.programHash ||
        receipt.definitionId !== p.source.definitionId
      )
        fail("Unaccounted physical source during characteristic observation");
      const { receiptHash, ...body } = receipt;
      if (hash(body) !== receiptHash) fail("Detached resolving selection receipt");
    }
    // Read-only stack accounting. These ids never enter a held resource zone or any action/payment.
    return missing;
  }
  const permanentResource = (state: AccessWindowState, physicalId: string) => {
    const current = state as ManaWindowState,
      permanent = current.permanents[physicalId];
    const program =
      turn!.manaPrograms.get(physicalId) ??
      turn!.permanentTutors?.programs.get(physicalId) ??
      turn!.permanentTutors?.startingFrames?.components?.programs.get(physicalId) ??
      dynamics?.programs.get(physicalId) ??
      attachment?.programs.get(physicalId) ??
      equipment?.programs.get(physicalId) ??
      scheduled?.programs.get(physicalId) ??
      (dynamics && (state as DynamicTutorState).dynamicEntryReceipts?.[physicalId]
        ? getDynamicTutorCharacteristics(
            basic,
            state as DynamicTutorState,
            physicalId,
            characteristicStack(state),
          )
        : undefined);
    if (!program) fail("Unbound battlefield lifecycle in resource observation");
    // Supported lifecycle depends on readiness, never on the exact entry turn.
    // All surviving sources become ready next turn; equivalent old lands do not
    // need separate timestamp histories in the probability state.
    return {
      faceIndex: permanent.faceIndex,
      tapped: permanent.tapped,
      readyToTap:
        !program.creature ||
        program.haste ||
        Boolean(
          equipment?.programs.size &&
          equipment.executor
            .keywordsFor(state as EquipmentProtectionState, physicalId, characteristicStack(state))
            .includes("haste"),
        ) ||
        Boolean(
          dynamics &&
          getDynamicTutorCharacteristics(
            basic,
            state as DynamicTutorState,
            physicalId,
            characteristicStack(state),
          ).haste,
        ) ||
        permanent.controllerSinceTurn < current.turn,
    };
  };
  input.state.library = [
    ...input.state.library.slice(0, input.knownTopCount),
    ...input.state.library
      .slice(input.knownTopCount)
      .sort((a, b) => classes.get(a)!.localeCompare(classes.get(b)!) || a.localeCompare(b)),
  ];
  const observe = (state: AccessWindowState, top: number) => ({
    ...(equipment
      ? {
          protectionAttachments: (state as EquipmentProtectionState).protectionAttachments,
          protectionPreparationHistory: (state as EquipmentProtectionState)
            .protectionPreparationHistory,
        }
      : {}),
    ...(attachment
      ? { attachmentDrawReceipt: (state as AttachmentDrawState).attachmentDrawReceipt }
      : {}),
    ...(scheduled
      ? {
          scheduledPhase: (state as ScheduledClockState).scheduledPhase,
          scheduledDrawHistory: histogram(
            (state as ScheduledClockState).scheduledDrawHistory ?? [],
          ),
          scheduledHistoryTurn: (state as ScheduledClockState).scheduledHistoryTurn,
          scheduledFiredTurn: (state as ScheduledClockState).scheduledFiredTurn,
          scheduledFiredEvents: (state as ScheduledClockState).scheduledFiredEvents,
          scheduledDrawReceipt: (state as ScheduledClockState).scheduledDrawReceipt,
        }
      : {}),
    ...(topSelection
      ? {
          topSelectionResolutions: Object.entries(
            (state as TopSelectionState).topSelectionReceipts ?? {},
          ).map(([id, r]) => ({ source: classes.get(id), programHash: r.programHash })),
        }
      : {}),
    ...(modal
      ? {
          modalResolutions: Object.entries(
            (state as ModalSelectionState).modalSelectionReceipts ?? {},
          ).map(([id, r]) => ({
            source: classes.get(id),
            choice: r.choice,
            nextInstruction: r.nextInstruction,
            failedMandatoryDraw: r.failedMandatoryDraw,
          })),
        }
      : {}),
    ...(dynamics
      ? {
          tutorContinuousEffects: (state as DynamicTutorState).tutorContinuousEffects,
          dynamicEntryReceipts: (state as DynamicTutorState).dynamicEntryReceipts,
        }
      : {}),
    hand: histogram(state.hand),
    battlefield: histogram(state.battlefield),
    graveyard: histogram(state.graveyard),
    command: histogram(state.command),
    exile: histogram(state.exile),
    known: histogram(state.knownPhysicalIds),
    knownTop: state.library.slice(0, top).map((id) => classes.get(id)!),
    unobservedByClass: histogram(
      selection
        ? selectionLibraryView(state as SelectionAccessState, top).unknownPhysicalIds
        : state.library.slice(top),
    ),
    ...(selection
      ? {
          knownBottom: selectionLibraryView(
            state as SelectionAccessState,
            top,
          ).knownBottomPhysicalIds.map((id) => classes.get(id)!),
          selectionResolutions: Object.entries(
            (state as SelectionAccessState).selectionUseReceipts ?? {},
          ).map(([id, receipt]) => ({
            source: classes.get(id),
            buyback: receipt.buyback,
            nextInstruction: receipt.nextInstruction,
          })),
        }
      : {}),
    ...(turn?.resourceEquivalence
      ? { manaEquivalence: manaEquivalence(state.mana) }
      : { mana: state.mana }),
    life: state.life,
    phase: state.phase,
    ...(turn
      ? {
          turn: (state as ManaWindowState).turn,
          landsPlayedThisTurn: (state as ManaWindowState).landsPlayedThisTurn,
          permanentResources: state.battlefield
            .map((id) => ({ sourceClass: classes.get(id), ...permanentResource(state, id) }))
            .sort((a, b) => hash(a).localeCompare(hash(b))),
        }
      : {}),
    ...(turn?.permanentTutors
      ? { commanderCasts: (state as PermanentTutorState).commanderCasts }
      : {}),
    ...(turn?.permissionSources
      ? {
          permissionWindows: (state as PermissionState).permissionWindows,
          permissionUseCounts: (state as PermissionState).permissionUseCounts,
        }
      : {}),
  });
  const nodes = new Map<string, Node>(),
    memo = new Map<string, string>();
  const terminalHints = new Set<string>(),
    chanceSuccessors = new Map<string, { realize: () => string; view?: Node }>();
  let chanceSuccessorsRealized = 0;
  const pendingNodes = new Map<string, () => Node>(),
    policyFrames = new Map<string, () => number[]>();
  const observations = new Map<string, ReturnType<typeof observe>>(),
    actionDetails = new Map<string, Action>();
  const stageAllocations: Record<string, number> = {};
  type ClosureUses = Extract<Action, { kind: "deterministic-suffix" }>["uses"];
  type ClosureShape = {
    sourceZones: Array<(typeof zones)[number]>;
    mana: AccessWindowState["mana"];
    life: number;
    landsPlayedThisTurn: number;
    permanents: Record<string, { faceIndex: number; tapped: boolean }>;
    uses: ClosureUses;
    achievedEventIds: string[];
  };
  const resourceClosureCache = { hits: 0, computations: 0, storedShapes: 0, evictions: 0 };
  const closureCache = new Map<string, ClosureShape[]>();
  let operations = 0,
    edgeCount = 0;
  function capacityFailure(resource: CompilerCapacityDiagnostic["resource"]): never {
    throw new SourceBoundAccessError(
      "Access compiler " +
        { states: "state", edges: "edge", operations: "operation" }[resource] +
        " budget exceeded",
      {
        schemaVersion: "AccessCompilerCapacityDiagnostic@1",
        resource,
        allocatedStates: memo.size + (chanceDemand ? chanceSuccessors.size : 0),
        completedStates: nodes.size,
        completedEdges: edgeCount,
        compilerOperations: operations,
        stageAllocations: { ...stageAllocations },
        resourceClosureCache: { ...resourceClosureCache },
      },
    );
  }
  const spend = () => {
    turn?.onCompilerSpend?.();
    if (++operations > input.budget.maximumCompilerOperations) capacityFailure("operations");
  };
  const physicallyImpossibleEvents = new Set<string>();
  const selectionChoiceProgress = new Map<string, number[]>();
  const scheduledActionRanks = new Map<string, number[]>();
  function recordScheduledDraw(state: AccessWindowState, ids: string[]) {
    if (!scheduled || (state as ManaWindowState).turn < 1) return;
    const current = state as ScheduledClockState;
    if (current.scheduledHistoryTurn !== current.turn) {
      current.scheduledHistoryTurn = current.turn;
      current.scheduledDrawHistory = [];
    }
    current.scheduledDrawHistory = [...new Set([...(current.scheduledDrawHistory ?? []), ...ids])];
  }
  function attachmentFrame(state: AccessWindowState) {
    if (!attachment) return [];
    const eligible = [...turn!.manaPrograms].filter(([, p]) => p.creature).map(([id]) => id),
      potential = eligible.some((id) => state.hand.includes(id) || state.battlefield.includes(id));
    return [
      potential && [...attachment.programs].some(([id]) => state.battlefield.includes(id)) ? 1 : 0,
      potential
        ? Math.max(
            0,
            ...[...attachment.programs]
              .filter(([id]) => state.hand.includes(id))
              .map(([, p]) => compileWindowPaymentProgress([p.printedManaCost])(state)),
          )
        : 0,
    ];
  }
  function scheduledFrame(state: AccessWindowState) {
    if (!scheduled) return [];
    const current = state as ScheduledClockState,
      active = [...scheduled.programs].filter(([id]) => state.battlefield.includes(id)),
      loss = active.reduce(
        (n, [, p]) =>
          n +
          p.instructions
            .filter((i) => i.operation === "lose-life")
            .reduce((n, i) => n + i.count, 0),
        0,
      ),
      future = current.turn < turn!.byTurn;
    const live = future
      ? state.life > loss
        ? active.length
        : active.length
          ? -active.length
          : 0
      : 0;
    return [
      live,
      Math.max(
        0,
        ...[...scheduled.programs]
          .filter(([id]) => state.hand.includes(id))
          .map(([, p]) => compileWindowPaymentProgress([p.printedManaCost])(state)),
      ),
    ];
  }
  function actualGoalProgress(state: AccessWindowState) {
    return Math.max(
      0,
      ...input.events
        .filter((e) => input.objectiveEventIds.includes(e.eventId))
        .map((e) => matchSlots(e, (id, zone) => state[zone].includes(id)) / e.slots.length),
    );
  }
  function remainingScheduledLoss(state: AccessWindowState) {
    const current = state as ScheduledClockState;
    return [...scheduled!.programs]
      .filter(
        ([id, p]) =>
          state.battlefield.includes(id) &&
          current.permanents[id].enteredTurn < current.turn &&
          !(current.scheduledFiredEvents ?? []).includes(
            JSON.stringify([id, p.programHash, p.stage]),
          ),
      )
      .reduce(
        (n, [, p]) =>
          n +
          p.instructions
            .filter((i) => i.operation === "lose-life")
            .reduce((n, i) => n + i.count, 0),
        0,
      );
  }
  function scheduledRank(
    owner: string,
    selected: { actionId: string; target: string },
    rank: number[],
  ) {
    scheduledActionRanks.set(JSON.stringify([owner, selected.actionId]), rank);
    return selected;
  }
  const modalPreparationRanks = new Map<string, number>();
  function modalResourceFrame(state: AccessWindowState) {
    const current = Object.values(state.mana).reduce((n, v) => n + v, 0),
      window = state as ManaWindowState;
    const ready = [...turn!.manaPrograms].reduce((total, [id, program]) => {
      const permanent = window.permanents[id];
      if (
        !permanent ||
        (program.creature && !program.haste && permanent.controllerSinceTurn >= window.turn)
      )
        return total;
      return (
        total +
        Math.max(
          0,
          ...program.modes
            .filter(
              (mode) =>
                !mode.sacrifice &&
                (!mode.tap || !permanent.tapped) &&
                mode.costStrings.every((cost) => /^(?:\{0\})*$/.test(cost)),
            )
            .flatMap((mode) =>
              mode.production.map((pool) => Object.values(pool).reduce((n, v) => n + v, 0)),
            ),
        )
      );
    }, 0);
    return [current + ready, current];
  }
  const selectionDecisionAliases = new Map<string, string>();
  function selectionProgress(state: AccessWindowState, top: number) {
    const objectives = input.events.filter(
      (event) =>
        input.objectiveEventIds.includes(event.eventId) &&
        !physicallyImpossibleEvents.has(event.eventId),
    );
    if (!objectives.length) return [0, 0];
    return [
      Math.max(
        ...objectives.map(
          (event) =>
            matchSlots(
              event,
              (source, zone) =>
                state[zone].includes(source) ||
                (zone !== "command" && state.library.slice(0, top).includes(source)),
            ) / event.slots.length,
        ),
      ),
      -Math.min(
        top,
        ...state.library
          .slice(0, top)
          .flatMap((source, index) =>
            objectives.some((event) =>
              event.slots.some(
                (slot) =>
                  slot.zone !== "command" &&
                  !state[slot.zone].includes(source) &&
                  slot.physicalIds.includes(source),
              ),
            )
              ? [index]
              : [],
          ),
      ),
    ];
  }
  if (additional)
    for (const event of input.events) {
      const assigned = new Map<string, number>();
      const assign = (slot: number, seen: Set<string>): boolean => {
        for (const physicalId of event.slots[slot].physicalIds) {
          spend();
          if (seen.has(physicalId)) continue;
          seen.add(physicalId);
          const previous = assigned.get(physicalId);
          if (previous === undefined || assign(previous, seen)) {
            assigned.set(physicalId, slot);
            return true;
          }
        }
        return false;
      };
      if (!event.slots.every((_, index) => assign(index, new Set())))
        physicallyImpossibleEvents.add(event.eventId);
    }
  const paymentChecks = new Map<string, ReturnType<typeof compileWindowPaymentCheck>>();
  function canPay(costs: string[], state: AccessWindowState) {
    const key = JSON.stringify(costs);
    if (!paymentChecks.has(key)) {
      spend();
      paymentChecks.set(key, compileWindowPaymentCheck(costs));
    }
    return paymentChecks.get(key)!(state);
  }
  const startingProgress = turn?.permanentTutors?.startingFrames?.startupProgress
    ? input.events
        .filter((event) => input.objectiveEventIds.includes(event.eventId))
        .map((event) => ({
          progress: compileWindowPaymentProgress(turn!.eventCosts.get(event.eventId)!),
          colored: Object.fromEntries(
            MANA_COLORS.map((color) => [
              color,
              turn!.eventCosts
                .get(event.eventId)!
                .reduce(
                  (sum, cost) =>
                    sum + (cost.match(new RegExp("\\{" + color + "\\}", "g")) ?? []).length,
                  0,
                ),
            ]),
          ) as AccessWindowState["mana"],
        }))
    : [];
  const permanentProgress = new Map<string, ReturnType<typeof compileWindowPaymentProgress>>();
  const dynamicProgress = new Map<string, ReturnType<typeof compileWindowPaymentProgress>>();
  function dynamicPaymentProgress(state: AccessWindowState, potential: boolean) {
    if (!dynamics) return 0;
    const resources = { mana: { ...state.mana }, life: state.life },
      current = state as DynamicTutorState;
    if (potential)
      for (const [id, program] of turn!.manaPrograms) {
        const permanent = current.permanents[id];
        if (
          !permanent ||
          permanent.tapped ||
          program.sourceKind === "ritual" ||
          (program.creature &&
            !program.haste &&
            !getDynamicTutorCharacteristics(basic, current, id, characteristicStack(current))
              .haste &&
            permanent.controllerSinceTurn >= current.turn)
        )
          continue;
        for (const color of MANA_COLORS)
          resources.mana[color] += Math.max(
            0,
            ...program.modes.flatMap((mode) => mode.production.map((p) => p[color])),
          );
      }
    const additionalProgress = additional
      ? [...additional.programs]
          .filter(([id]) => state.hand.includes(id))
          .flatMap(([, p]) => {
            const hasBody = state.battlefield.some((id) =>
              facts
                .get(cards.get(id)!)!
                .faces.find((face) => face.faceIndex === current.permanents[id].faceIndex)!
                .cardTypes.includes("Creature"),
            );
            const bodyCosts = hasBody
              ? [[]]
              : state.hand.flatMap((id) => {
                  const body =
                    turn!.manaPrograms.get(id) ??
                    turn!.permanentTutors?.startingFrames?.components?.programs.get(id);
                  return body?.creature && body.deploymentCost ? [[body.deploymentCost]] : [];
                });
            return bodyCosts.map((cost) => {
              const costs = [...cost, p.printedManaCost],
                key = JSON.stringify(costs);
              if (!dynamicProgress.has(key))
                dynamicProgress.set(key, compileWindowPaymentProgress(costs));
              return dynamicProgress.get(key)!(resources);
            });
          })
      : [];
    return Math.max(
      0,
      ...additionalProgress,
      ...[...dynamics.programs]
        .filter(([id]) => state.hand.includes(id) || state.battlefield.includes(id))
        .map(([id, p]) => {
          const goalValues = input.events
              .flatMap((e) =>
                e.slots.filter((s) => s.zone === "battlefield").flatMap((s) => s.physicalIds),
              )
              .filter(
                (target) => state.library.includes(target) || state.graveyard.includes(target),
              )
              .filter((target) => p.candidateOracleIds.includes(cards.get(target)!))
              .map((target) => facts.get(cards.get(target)!)!.manaValue),
            x = goalValues.length ? Math.min(...goalValues) : 0,
            costs =
              p.sourceMode === "spell"
                ? [p.castingCost.replaceAll("{X}", "{" + x + "}")]
                : [...(state.hand.includes(id) ? [p.castingCost] : []), p.activationCost!],
            key = JSON.stringify(costs);
          if (!dynamicProgress.has(key))
            dynamicProgress.set(key, compileWindowPaymentProgress(costs));
          return dynamicProgress.get(key)!(resources);
        }),
    );
  }
  function componentPaymentProgress(state: AccessWindowState, potential: boolean) {
    const components = turn?.permanentTutors?.startingFrames?.components;
    if (!components) return 0;
    const resources = { mana: { ...state.mana }, life: state.life };
    if (potential)
      for (const [physicalId, program] of turn!.manaPrograms) {
        if (!state.battlefield.includes(physicalId)) continue;
        const permanent = (state as ManaWindowState).permanents[physicalId];
        if (
          program.sourceKind === "ritual" ||
          permanent.tapped ||
          (program.creature &&
            !program.haste &&
            !(
              dynamics &&
              getDynamicTutorCharacteristics(
                basic,
                state as DynamicTutorState,
                physicalId,
                characteristicStack(state),
              ).haste
            ) &&
            permanent.controllerSinceTurn >= (state as ManaWindowState).turn)
        )
          continue;
        const modes = program.modes.filter((mode) =>
          canPay(mode.costStrings.length ? mode.costStrings : ["{0}"], state),
        );
        for (const color of MANA_COLORS)
          resources.mana[color] += Math.max(
            0,
            ...modes.flatMap((mode) => mode.production.map((pool) => pool[color])),
          );
      }
    return Math.max(
      0,
      ...[...components.programs]
        .filter(
          ([physicalId]) =>
            state.hand.includes(physicalId) ||
            state.command.includes(physicalId) ||
            state.battlefield.includes(physicalId),
        )
        .flatMap(([physicalId, program]) =>
          input.events
            .filter((event) => input.objectiveEventIds.includes(event.eventId))
            .map((event) => {
              const costs = [
                  ...(state.battlefield.includes(physicalId)
                    ? []
                    : [
                        program.deploymentCost,
                        ...(state.command.includes(physicalId)
                          ? [
                              "{" +
                                2 *
                                  ((state as PermanentTutorState).commanderCasts?.[physicalId] ??
                                    0) +
                                "}",
                            ]
                          : []),
                      ]),
                  ...turn!.eventCosts.get(event.eventId)!,
                ],
                key = "component:" + JSON.stringify(costs);
              if (!permanentProgress.has(key))
                permanentProgress.set(key, compileWindowPaymentProgress(costs));
              return permanentProgress.get(key)!(resources);
            }),
        ),
    );
  }
  const tutorPaymentProgress = turn?.tutorSources
    ? [...turn.tutorSources].map(([physicalId, program]) => ({
        physicalId,
        sourceCheck: compileWindowPaymentCheck([program.printedManaCost]),
        checks: [...turn.eventCosts.values()].map((costs) => {
          spend();
          return compileWindowPaymentProgress([program.printedManaCost, ...costs]);
        }),
      }))
    : [];
  function recordAllocation(stage: string, state: AccessWindowState) {
    const key = stage + (turn ? "@turn:" + (state as ManaWindowState).turn : "");
    stageAllocations[key] = (stageAllocations[key] ?? 0) + 1;
  }
  function intern(
    context: { stage: string; [key: string]: unknown },
    state: AccessWindowState,
    top: number,
    build: (id: string) => Node,
  ): string {
    spend();
    const observation = observe(state, top),
      key = hash([context, observation]),
      existing = memo.get(key);
    if (existing) return existing;
    if (memo.size + (chanceDemand ? chanceSuccessors.size : 0) >= input.budget.maximumStates)
      capacityFailure("states");
    const id = "access-state:" + key;
    memo.set(key, id);
    recordAllocation(context.stage, state);
    if (lazyRanking && context.stage === "terminal") terminalHints.add(id);
    const complete = () => {
      const node = build(id);
      edgeCount +=
        node.kind === "chance"
          ? node.outcomes.length
          : node.kind === "decision"
            ? node.actions.length
            : 0;
      if (edgeCount > input.budget.maximumEdges) capacityFailure("edges");
      nodes.set(id, node);
      if (node.kind === "decision") observations.set(id, observation);
      return node;
    };
    if (deferred) {
      pendingNodes.set(id, complete);
      policyFrames.set(id, () => {
        const objectives = input.events.filter(
          (event) =>
            input.objectiveEventIds.includes(event.eventId) &&
            !physicallyImpossibleEvents.has(event.eventId),
        );
        if (!objectives.length) return [0, 0];
        const matched = objectives.map((event) =>
          matchSlots(event, (source, zone) => state[zone].includes(source)),
        );
        return [
          Math.max(...objectives.map((event, index) => matched[index] / event.slots.length)),
          matched.reduce((sum, value) => sum + value, 0),
          ...(selection
            ? [
                Math.max(
                  ...objectives.map(
                    (event) =>
                      matchSlots(
                        event,
                        (source, zone) =>
                          state[zone].includes(source) ||
                          (zone !== "command" && state.library.slice(0, top).includes(source)),
                      ) / event.slots.length,
                  ),
                ),
                -Math.min(
                  top,
                  ...state.library
                    .slice(0, top)
                    .flatMap((source, index) =>
                      objectives.some((event) =>
                        event.slots.some(
                          (slot) =>
                            slot.zone !== "command" &&
                            !state[slot.zone].includes(source) &&
                            slot.physicalIds.includes(source),
                        ),
                      )
                        ? [index]
                        : [],
                    ),
                ),
              ]
            : []),
          ...(equipment
            ? [
                [...equipment.programs.keys()].filter((id) => state.battlefield.includes(id))
                  .length,
                Object.values(
                  (state as EquipmentProtectionState).protectionAttachments ?? {},
                ).filter((id) =>
                  input.events.some((e) => e.slots.some((slot) => slot.physicalIds.includes(id))),
                ).length,
              ]
            : []),
          ...(attachment ? attachmentFrame(state) : []),
          ...(scheduled ? scheduledFrame(state) : []),
          ...(dynamics
            ? [dynamicPaymentProgress(state, true), dynamicPaymentProgress(state, false)]
            : []),
          ...(turn?.permanentTutors?.startingFrames?.startupProgress
            ? [
                Math.max(0, ...startingProgress.map((row) => row.progress(state))),
                Math.max(
                  0,
                  ...startingProgress.map((row) =>
                    MANA_COLORS.reduce(
                      (sum, color) =>
                        sum +
                        Math.min(state.mana[color], row.colored[color]) /
                          Math.max(
                            1,
                            [...turn.manaPrograms].filter(
                              ([id, program]) =>
                                state.battlefield.includes(id) &&
                                program.modes.some((mode) =>
                                  mode.production.some((pool) => pool[color] > 0),
                                ),
                            ).length,
                          ),
                      0,
                    ),
                  ),
                ),
              ]
            : []),
          ...(turn?.permanentTutors?.startingFrames?.components
            ? [
                [...turn.permanentTutors.startingFrames.components.programs.keys()].filter((id) =>
                  state.battlefield.includes(id),
                ).length,
                componentPaymentProgress(state, false),
                componentPaymentProgress(state, true),
              ]
            : []),
          ...(turn?.permanentTutors
            ? [
                [...turn.permanentTutors.programs.keys()].filter((id) =>
                  state.battlefield.includes(id),
                ).length,
                Math.max(
                  0,
                  ...[...turn.permanentTutors.programs]
                    .filter(
                      ([id]) =>
                        state.hand.includes(id) ||
                        state.command.includes(id) ||
                        state.battlefield.includes(id),
                    )
                    .flatMap(([id, program]) =>
                      objectives.map((event) => {
                        const key = JSON.stringify([
                          id,
                          state.battlefield.includes(id),
                          state.command.includes(id)
                            ? (state as PermanentTutorState).commanderCasts?.[id]
                            : null,
                          event.eventId,
                        ]);
                        if (!permanentProgress.has(key))
                          permanentProgress.set(
                            key,
                            compileWindowPaymentProgress([
                              ...(state.battlefield.includes(id)
                                ? []
                                : [
                                    program.deploymentCost,
                                    ...(state.command.includes(id)
                                      ? [
                                          "{" +
                                            2 *
                                              ((state as PermanentTutorState).commanderCasts?.[
                                                id
                                              ] ?? 0) +
                                            "}",
                                        ]
                                      : []),
                                  ]),
                              ...program.activationManaCosts,
                              ...turn!.eventCosts.get(event.eventId)!,
                            ]),
                          );
                        return permanentProgress.get(key)!(state);
                      }),
                    ),
                ),
              ]
            : []),
          ...(turn?.tutorSources
            ? [
                Math.max(
                  ...objectives.map(
                    (event) =>
                      matchSlots(
                        event,
                        (source, zone) =>
                          state[zone].includes(source) ||
                          (zone === "hand" && state.library.slice(0, top).includes(source)),
                      ) / event.slots.length,
                  ),
                ),
              ]
            : []),
          ...(turn?.tutorSources && turn.support
            ? [
                [...turn.support.distinguished].filter(
                  (id) => state.hand.includes(id) || state.battlefield.includes(id),
                ).length,
              ]
            : []),
          ...(turn?.tutorSources && turn.support
            ? [
                tutorPaymentProgress.some(
                  (row) => state.hand.includes(row.physicalId) && row.sourceCheck(state),
                )
                  ? 1
                  : 0,
              ]
            : []),
          ...(turn?.tutorSources
            ? [
                Math.max(
                  0,
                  ...tutorPaymentProgress
                    .filter((row) => state.hand.includes(row.physicalId))
                    .flatMap((row) => row.checks.map((check) => check(state))),
                ),
              ]
            : []),
          ...(turn?.support
            ? [
                Math.max(...[...turn.support.progress.values()].map((check) => check(state))),
                [...turn.support.distinguished].filter(
                  (id) => state.hand.includes(id) || state.battlefield.includes(id),
                ).length,
              ]
            : []),
          state.battlefield.filter((source) => turn?.manaPrograms.has(source)).length,
          state.hand.filter((source) => turn?.manaPrograms.has(source)).length +
            (turn?.permissionSources
              ? state.exile.filter(
                  (source) => turn.manaPrograms.has(source) && activePermission(state, source),
                ).length
              : 0),
          state.life,
        ];
      });
    } else complete();
    return id;
  }
  function deferredChanceSuccessor(
    parent: string,
    key: string,
    state: AccessWindowState,
    realize: () => string,
  ) {
    spend();
    const id = "access-outcome:" + hash({ parent, key });
    if (chanceSuccessors.has(id)) return id;
    if (memo.size + chanceSuccessors.size >= input.budget.maximumStates) capacityFailure("states");
    recordAllocation("sampled-chance-successor", state);
    chanceSuccessors.set(id, { realize });
    return id;
  }
  function getNode(id: string): Node {
    const deferredOutcome = chanceDemand ? chanceSuccessors.get(id) : undefined;
    if (deferredOutcome) {
      if (deferredOutcome.view) return deferredOutcome.view;
      spend();
      const realId = deferredOutcome.realize(),
        resolved = getNode(realId),
        view = { ...resolved, id };
      if (selection)
        selectionDecisionAliases.set(id, selectionDecisionAliases.get(realId) ?? realId);
      edgeCount +=
        view.kind === "chance"
          ? view.outcomes.length
          : view.kind === "decision"
            ? view.actions.length
            : 0;
      if (edgeCount > input.budget.maximumEdges) capacityFailure("edges");
      deferredOutcome.view = view;
      chanceSuccessorsRealized++;
      const observation = observations.get(realId);
      if (observation) observations.set(id, observation);
      return view;
    }

    const current = nodes.get(id);
    if (current) return current;
    const pending = pendingNodes.get(id);
    if (!pending) fail("Unknown lazy model node");
    pendingNodes.delete(id);
    return pending();
  }
  function modalCastRank(detail: Action | undefined) {
    if (detail?.kind !== "selection-cast" || !detail.modalChoice) return [0, 0];
    const resource = { mana: detail.remainingMana, life: detail.life };
    const eventReserve = Math.max(
      0,
      ...input.events
        .filter((e) => input.objectiveEventIds.includes(e.eventId))
        .map((e) => Number(compileWindowPaymentCheck(turn!.eventCosts.get(e.eventId)!)(resource))),
    );
    return [eventReserve, detail.modalChoice.chosenX];
  }
  function policyAction(id: string, actions: ReadonlyArray<{ actionId: string; target: string }>) {
    if (!deferred || getNode(id).kind !== "decision" || !actions.length)
      fail("Invalid observed policy decision");
    const sourceIdentity = new Map(
      [...classes].map(([physicalId, key]) => [key, cards.get(physicalId)!]),
    );
    function normalized(value: unknown): unknown {
      if (typeof value === "string") return cards.get(value) ?? sourceIdentity.get(value) ?? value;
      if (Array.isArray(value)) return value.map(normalized);
      if (value && typeof value === "object")
        return Object.fromEntries(
          Object.entries(value).map(([key, child]) => [key, normalized(child)]),
        );
      return value;
    }
    const payableAttachment = Boolean(
      attachment && actions.some((a) => actionDetails.get(a.actionId)?.kind === "attachment-equip"),
    );
    const payableSelection = Boolean(
      selection && actions.some((a) => actionDetails.get(a.actionId)?.kind === "selection-cast"),
    );
    const payablePermission = Boolean(
      turn?.permissionSources &&
      actions.some(
        (action) => actionDetails.get(action.actionId)?.kind === "cast-permission-source",
      ),
    );
    const ranked = actions.map((action) => {
      const target = lazyRanking
          ? (nodes.get(action.target) ??
            (terminalHints.has(action.target)
              ? getNode(action.target)
              : { kind: "unexpanded-nonterminal" as const }))
          : getNode(action.target),
        positive =
          target.kind === "terminal" &&
          target.achievedRouteIds.some((route) => input.objectiveEventIds.includes(route));
      return {
        ...action,
        rank: [
          positive ? 1 : 0,
          ...(attachment
            ? [
                payableAttachment && actionDetails.get(action.actionId)?.kind === "attachment-equip"
                  ? 1
                  : 0,
              ]
            : []),
          ...(scheduled
            ? (scheduledActionRanks.get(
                JSON.stringify([selectionDecisionAliases.get(id) ?? id, action.actionId]),
              ) ?? [0, 0, 0, 0])
            : []),
          ...(selectionChoiceProgress.get(
            JSON.stringify([selectionDecisionAliases.get(id) ?? id, action.actionId]),
          ) ?? (selection ? [0, 0] : [])),
          target.kind === "terminal" ? 0 : 1,
          ...(turn?.permissionSources
            ? [
                payablePermission && actionDetails.get(action.actionId)?.kind !== "next-turn"
                  ? 1
                  : 0,
              ]
            : []),
          ...(selection
            ? [payableSelection && actionDetails.get(action.actionId)?.kind !== "next-turn" ? 1 : 0]
            : []),
          ...(modal
            ? [
                modalPreparationRanks.get(
                  JSON.stringify([selectionDecisionAliases.get(id) ?? id, action.actionId]),
                ) ?? 0,
                ...modalCastRank(actionDetails.get(action.actionId)),
              ]
            : []),
          ...(policyFrames.get(action.target)?.() ?? [0, 0, 0, 0, 0]),
          ...(turn?.permissionSources
            ? [actionDetails.get(action.actionId)?.kind === "cast-permission-source" ? 1 : 0]
            : []),
        ],
        key: hash(normalized(actionDetails.get(action.actionId))),
      };
    });
    ranked.sort((a, b) => {
      for (let index = 0; index < a.rank.length; index++)
        if (a.rank[index] !== b.rank[index]) return b.rank[index] - a.rank[index];
      return a.key.localeCompare(b.key) || a.actionId.localeCompare(b.actionId);
    });
    return ranked[0].actionId;
  }
  const slotMatchingCache = new Map<string, number>();
  function matchSlots(
    event: Input["events"][number],
    allows: (id: string, zone: Input["events"][number]["slots"][number]["zone"]) => boolean,
  ) {
    // Reuse only an identical bipartite graph. Current-zone matching and an
    // optimistic reachability bound can share a result only when every edge
    // agrees. Payments, remaining observations and their bounds stay outside.
    const eligible = event.slots.map((slot) => slot.physicalIds.map((id) => allows(id, slot.zone)));
    const key = JSON.stringify([event.eventId, eligible]);
    const cached = slotMatchingCache.get(key);
    if (cached !== undefined) {
      slotMatchingCache.delete(key);
      slotMatchingCache.set(key, cached);
      return cached;
    }
    const assigned = new Map<string, number>();
    function augment(slot: number, seen: Set<string>): boolean {
      for (let index = 0; index < event.slots[slot].physicalIds.length; index++) {
        spend();
        const id = event.slots[slot].physicalIds[index];
        if (!eligible[slot][index] || seen.has(id)) continue;
        seen.add(id);
        const owner = assigned.get(id);
        if (owner === undefined || augment(owner, seen)) {
          assigned.set(id, slot);
          return true;
        }
      }
      return false;
    }
    let matched = 0;
    for (let slot = 0; slot < event.slots.length; slot++) if (augment(slot, new Set())) matched++;
    if (slotMatchingCache.size >= RESOURCE_EQUIVALENCE_POLICY.slotMatchingCache.maximumEntries) {
      slotMatchingCache.delete(slotMatchingCache.keys().next().value!);
    }
    slotMatchingCache.set(key, matched);
    return matched;
  }
  function assessEvent(event: Input["events"][number], state: AccessWindowState) {
    const frame = turn?.permanentTutors?.startingFrames?.executors.get(event.eventId);
    if (frame) {
      spend();
      const result = frame.execute(state as ManaWindowState);
      if (result.status === "unsupported")
        fail("Unsupported bound starting frame: " + result.reasonCodes.join(","));
      const ready = result.status === "ready",
        check = turn?.support?.checks.get(event.eventId);
      return {
        slotsMatched: ready,
        achieved: ready && (!check || check(state, turn!.eventCosts.get(event.eventId)!)),
      };
    }
    const assigned = new Map<string, number>();
    function augment(slot: number, seen: Set<string>): boolean {
      for (const id of event.slots[slot].physicalIds) {
        spend();
        if (seen.has(id) || !state[event.slots[slot].zone].includes(id)) continue;
        seen.add(id);
        const owner = assigned.get(id);
        if (owner === undefined || augment(owner, seen)) {
          assigned.set(id, slot);
          return true;
        }
      }
      return false;
    }
    const slotsMatched = turn?.resourceEquivalence
      ? matchSlots(event, (id, zone) => state[zone].includes(id)) === event.slots.length
      : event.slots.every((_, index) => augment(index, new Set()));
    const check = turn?.support?.checks.get(event.eventId);
    if (check && slotsMatched) {
      spend();
      return { slotsMatched, achieved: check(state, turn!.eventCosts.get(event.eventId)!) };
    }
    return {
      slotsMatched,
      achieved:
        slotsMatched &&
        (!turn ||
          payWindowCosts(
            {
              hand: {},
              battlefield: {},
              graveyard: {},
              command: {},
              tapped: {},
              mana: state.mana,
              life: state.life,
            },
            turn.eventCosts.get(event.eventId)!,
          ).length > 0),
    };
  }
  function achieved(event: Input["events"][number], state: AccessWindowState) {
    return assessEvent(event, state).achieved;
  }
  const coloredAcquisitionCache = new Map<string, number>();
  const manaPaymentFloors = new Map<string, number>();
  function manaPaymentFloor(costs: readonly string[]) {
    const key = JSON.stringify(costs);
    if (!manaPaymentFloors.has(key)) manaPaymentFloors.set(key, windowManaPaymentLowerBound(costs));
    return manaPaymentFloors.get(key)!;
  }
  const sourceManaUpperBounds = new Map<string, number>();
  if (turn?.resourceEquivalence && !programs.size && !topSelection?.programs.size)
    for (const [source, program] of turn.manaPrograms) {
      // Every supported mode consumes the source or its tap. Counting all modes
      // deliberately permits incompatible choices, giving an upper bound. Ritual
      // deployment is paid once; permanent deployment and readiness are relaxed.
      const gross = program.modes.reduce(
        (sum, mode) =>
          sum +
          Math.max(
            0,
            Math.max(
              ...mode.production.map((pool) =>
                MANA_COLORS.reduce((total, color) => total + pool[color], 0),
              ),
            ) - (program.sourceKind === "ritual" ? 0 : manaPaymentFloor(mode.costStrings)),
          ),
        0,
      );
      const amount = Math.max(
        0,
        gross - (program.sourceKind === "ritual" ? manaPaymentFloor([program.deploymentCost!]) : 0),
      );
      sourceManaUpperBounds.set(
        source,
        Number.isSafeInteger(amount) ? amount : Number.POSITIVE_INFINITY,
      );
    }
  function totalManaAcquisitionLowerBound(
    event: Input["events"][number],
    state: AccessWindowState,
  ) {
    const required = manaPaymentFloor(turn!.eventCosts.get(event.eventId)!);
    if (!required) return 0;
    const components = new Set(event.slots.flatMap((slot) => slot.physicalIds));
    let available = MANA_COLORS.reduce((sum, color) => sum + state.mana[color], 0);
    const future: number[] = [];
    for (const [source, amount] of sourceManaUpperBounds) {
      if (
        state.hand.includes(source) ||
        state.battlefield.includes(source) ||
        (state.library.includes(source) && components.has(source))
      )
        available += amount;
      else if (state.library.includes(source)) future.push(amount);
    }
    if (available >= required) return 0;
    future.sort((a, b) => b - a);
    for (let count = 0; count < future.length; count++) {
      available += future[count];
      if (available >= required) return count + 1;
    }
    return Number.POSITIVE_INFINITY;
  }
  function coloredAcquisitionLowerBound(
    event: Input["events"][number],
    state: AccessWindowState,
  ): number {
    const required = MANA_COLORS.map(
      (color) =>
        (
          turn!.eventCosts
            .get(event.eventId)!
            .join("")
            .match(/\{[^}]+\}/g) ?? []
        ).filter((symbol) => symbol === "{" + color + "}").length,
    );
    if (
      !required.some(Boolean) ||
      required.reduce((size, count) => size * (count + 1), 1) >
        RESOURCE_EQUIVALENCE_POLICY.coloredAcquisitionBound.maximumDemandStates
    )
      return 0;
    const componentIds = new Set(event.slots.flatMap((slot) => slot.physicalIds));
    const sources = [...turn!.manaPrograms].map(([source, program]) => ({
      source,
      program,
      acquisition:
        state.hand.includes(source) || state.battlefield.includes(source)
          ? 0
          : state.library.includes(source)
            ? componentIds.has(source)
              ? 0
              : 1
            : -1,
    }));
    const modes = sources.flatMap(({ source, program, acquisition }, sourceIndex) =>
      acquisition < 0
        ? []
        : program.modes.map((mode) => ({
            source,
            sourceIndex,
            acquisition,
            production: mode.production,
            costs: MANA_COLORS.map(
              (color) =>
                (
                  [
                    ...(program.sourceKind === "ritual" ? [program.deploymentCost!] : []),
                    ...mode.costStrings,
                  ]
                    .join("")
                    .match(/\{[^}]+\}/g) ?? []
                ).filter((symbol) => symbol === "{" + color + "}").length,
            ),
          })),
    );
    if (modes.length > RESOURCE_EQUIVALENCE_POLICY.coloredAcquisitionBound.maximumModes) return 0;
    const caps = required.map(
      (needed, index) => needed + modes.reduce((sum, mode) => sum + mode.costs[index], 0),
    );
    const initial = MANA_COLORS.map((color, index) => Math.min(caps[index], state.mana[color]));
    const demandKey = required.join(",");
    const key =
      demandKey +
      ";" +
      initial.join(",") +
      ";" +
      sources.map((source) => source.acquisition).join(",");
    const cached = coloredAcquisitionCache.get(key);
    if (cached !== undefined) return cached;
    type Cover = { mana: number[]; mask: number };
    const queues: Cover[][] = Array.from({ length: modes.length + 1 }, () => []);
    queues[0].push({ mana: initial, mask: 0 });
    const seen = new Map<string, number>([["0;" + initial.join(","), 0]]);
    for (let acquisitions = 0; acquisitions < queues.length; acquisitions++) {
      for (let cursor = 0; cursor < queues[acquisitions].length; cursor++) {
        spend();
        const cover = queues[acquisitions][cursor];
        if (seen.get(cover.mask + ";" + cover.mana.join(",")) !== acquisitions) continue;
        if (required.every((needed, index) => cover.mana[index] >= needed)) {
          coloredAcquisitionCache.set(key, acquisitions);
          return acquisitions;
        }
        for (let index = 0; index < modes.length; index++) {
          const mode = modes[index];
          if (
            cover.mask & (1 << index) ||
            mode.costs.some((cost, color) => cover.mana[color] < cost)
          )
            continue;
          const alreadyAcquired = modes.some(
            (other, prior) =>
              other.sourceIndex === mode.sourceIndex && !!(cover.mask & (1 << prior)),
          );
          const nextAcquisitions = acquisitions + (alreadyAcquired ? 0 : mode.acquisition),
            mask = cover.mask | (1 << index);
          for (const production of mode.production) {
            spend();
            const mana = MANA_COLORS.map((color, colorIndex) =>
              Math.min(
                caps[colorIndex],
                cover.mana[colorIndex] - mode.costs[colorIndex] + production[color],
              ),
            );
            if (mana.every((amount, color) => amount <= cover.mana[color])) continue;
            const nextKey = mask + ";" + mana.join(","),
              prior = seen.get(nextKey);
            if (prior !== undefined && prior <= nextAcquisitions) continue;
            seen.set(nextKey, nextAcquisitions);
            if (
              seen.size > RESOURCE_EQUIVALENCE_POLICY.coloredAcquisitionBound.maximumRelaxedStates
            )
              return 0;
            queues[nextAcquisitions].push({ mana, mask });
          }
        }
      }
    }
    // Generic/permanent deployment costs, tap conflicts and non-mana limits
    // remain relaxed; colored ritual/activation payments retain their order.
    // This is only a necessary-condition bound, never a payment witness.
    coloredAcquisitionCache.set(key, Number.POSITIVE_INFINITY);
    return Number.POSITIVE_INFINITY;
  }
  function canEverAchieve(
    event: Input["events"][number],
    state: AccessWindowState,
    pendingObservations = 0,
  ) {
    if (physicallyImpossibleEvents.has(event.eventId)) return false;
    if (dynamics) return true;
    if (impossibleEvents.has(event.eventId)) return false;
    const libraryReachable =
      pendingObservations > 0 ||
      !turn?.resourceEquivalence ||
      programs.size > 0 ||
      Boolean(topSelection?.programs.size) ||
      (state as ManaWindowState).turn < turn.byTurn;
    const reachable = (
      physicalId: string,
      zone: Input["events"][number]["slots"][number]["zone"],
      includeLibrary: boolean,
    ) => {
      if (state[zone].includes(physicalId)) return true;
      const inHandOrLibrary =
        state.hand.includes(physicalId) || (includeLibrary && state.library.includes(physicalId));
      if (zone === "hand") return includeLibrary && state.library.includes(physicalId);
      if (zone === "command") return false; // No command-return action in this grammar.
      const program = turn?.manaPrograms.get(physicalId);
      if (
        zone === "battlefield" &&
        turn?.permanentTutors?.startingFrames?.components &&
        (inHandOrLibrary || state.command.includes(physicalId)) &&
        (turn.permanentTutors.startingFrames.components.programs.has(physicalId) ||
          turn.permanentTutors.programs.has(physicalId))
      )
        return true;
      if (zone === "battlefield")
        return inHandOrLibrary && !!program && program.sourceKind !== "ritual";
      // Cleanup may discard any hand card; this deliberately overestimates it.
      return (
        inHandOrLibrary ||
        (state.battlefield.includes(physicalId) && !!program?.modes.some((mode) => mode.sacrifice))
      );
    };
    if (turn?.resourceEquivalence && !programs.size && !topSelection?.programs.size) {
      const matched = matchSlots(event, (id, zone) => reachable(id, zone, false));
      // Only one natural draw remains per future turn. Maximum matching on
      // already accessible physical cards gives a conservative lower bound on
      // how many distinct library acquisitions the event still requires.
      const componentAcquisitions = event.slots.length - matched,
        remaining = pendingObservations + turn.byTurn - (state as ManaWindowState).turn;
      if (
        componentAcquisitions > remaining ||
        componentAcquisitions +
          Math.max(
            totalManaAcquisitionLowerBound(event, state),
            coloredAcquisitionLowerBound(event, state),
          ) >
          remaining
      )
        return false;
    }
    return (
      matchSlots(event, (id, zone) => reachable(id, zone, libraryReachable)) === event.slots.length
    );
  }
  function terminal(state: AccessWindowState, top: number, lost = false): string {
    if (turn?.resourceEquivalence) {
      // No further transitions can observe a terminal's physical state. Only
      // its complete reward vector matters, including non-objective events.
      spend();
      const achievedRouteIds = lost
        ? []
        : input.events
            .filter((event) => achieved(event, state))
            .map((event) => event.eventId)
            .sort();
      const key = hash({ stage: "absorbing-terminal", achievedRouteIds }),
        existing = memo.get(key);
      if (existing) return existing;
      if (memo.size + (chanceDemand ? chanceSuccessors.size : 0) >= input.budget.maximumStates)
        capacityFailure("states");
      const id = "access-state:" + key;
      memo.set(key, id);
      recordAllocation("absorbing-terminal", state);
      nodes.set(id, { id, kind: "terminal", achievedRouteIds });
      return id;
    }
    return intern({ stage: "terminal", lost }, state, top, (id) => ({
      id,
      kind: "terminal",
      achievedRouteIds: lost
        ? []
        : input.events.filter((event) => achieved(event, state)).map((event) => event.eventId),
    }));
  }
  function action(detail: Action, target: string) {
    const actionId = (detail.kind === "stop" ? "0-stop:" : "1-action:") + hash(detail);
    actionDetails.set(actionId, detail);
    return { actionId, target };
  }
  function selectionChoice(
    ownerId: string,
    detail: Extract<Action, { kind: "selection-choice" }>,
    state: AccessWindowState,
    top: number,
    source: string,
    index: number,
  ) {
    const progress = selectionProgress(state, top),
      selected = action(detail, resolve(state, top, source, index));
    selectionChoiceProgress.set(JSON.stringify([ownerId, selected.actionId]), progress);
    return selected;
  }

  function resolveSelection(
    state: AccessWindowState,
    top: number,
    source: string,
    index: number,
  ): string {
    const program = selection!.programs.get(source)!,
      ref = { physicalId: source, definitionId: program.source.definitionId };
    if (index === program.instructions.length) {
      const done = selection!.executor.finishUse(state as SelectionAccessState, ref);
      return "lost" in done && done.lost
        ? terminal(done.state, top, true)
        : decide(done.state, top);
    }
    const step =
      program.schemaVersion === "BoundSelectionAccessProgram@2"
        ? (
            selection!.executor as ReturnType<typeof createBoundSelectionAccessExecutorV2>
          ).resolutionSteps(state, ref)[index]
        : program.instructions[index];
    if (step.operation === "exile-graveyard-targets") {
      const next = selection!.executor.applyKnownStep(state, ref, index, { knownTopCount: top });
      return resolveSelection(next.state, next.knownTopCount, source, index + 1);
    }
    if (step.operation === "shuffle")
      return intern({ stage: "selection-shuffle", source, index }, state, top, (id) => ({
        id,
        kind: "decision",
        actions: (step.optional ? [false, true] : [true]).map((shuffle) => {
          spend();
          const next = selection!.executor.applyKnownStep(
            state as SelectionAccessState,
            ref,
            index,
            { knownTopCount: top, shuffle },
          );
          return selectionChoice(
            id,
            {
              kind: "selection-choice",
              physicalId: source,
              definitionId: ref.definitionId,
              index,
              top: [],
              moved: [],
              shuffle,
            },
            next.state,
            next.knownTopCount,
            source,
            index + 1,
          );
        }),
      }));
    const due = Math.min(step.count, state.library.length),
      normalized = normalizeSelectionLibraryKnowledge(state as SelectionAccessState, top);
    state = normalized.state;
    top = normalized.knownTopCount;
    if (top < due)
      return intern({ stage: "selection-observe", source, index }, state, top, (id) => {
        const groups = new Map<string, string[]>();
        for (const physicalId of selectionLibraryView(state as SelectionAccessState, top)
          .unknownPhysicalIds) {
          const key = classes.get(physicalId)!;
          groups.set(key, [...(groups.get(key) ?? []), physicalId]);
        }
        return {
          id,
          kind: "chance",
          outcomes: [...groups]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([key, members]) => {
              const take = () => {
                spend();
                const next = copy(state),
                  physicalId = [...members].sort()[0];
                next.library = [
                  ...state.library.slice(0, top),
                  physicalId,
                  ...state.library.slice(top).filter((id) => id !== physicalId),
                ];
                next.knownPhysicalIds = [...new Set([...next.knownPhysicalIds, physicalId])].sort();
                return resolveSelection(next, top + 1, source, index);
              };
              return {
                weight: members.length,
                target: chanceDemand ? deferredChanceSuccessor(id, key, state, take) : take(),
              };
            }),
        };
      });
    if (step.operation === "draw") {
      const next = selection!.executor.applyKnownStep(state as SelectionAccessState, ref, index, {
        knownTopCount: top,
      });
      if (scheduled)
        recordScheduledDraw(
          next.state,
          next.state.hand.filter((id) => !state.hand.includes(id)),
        );
      return next.lost && program.schemaVersion === "BoundSelectionAccessProgram@1"
        ? terminal(next.state, next.knownTopCount, true)
        : resolve(next.state, next.knownTopCount, source, index + 1);
    }
    const operation = step.operation;
    return intern({ stage: "selection-partition", source, index }, state, top, (id) => {
      const observed = state.library.slice(0, due),
        choices =
          program.schemaVersion === "BoundSelectionAccessProgram@2"
            ? enumerateDeclaredModalSelectionChoices(observed, (physicalId) => {
                const needed = input.events.some(
                  (e) =>
                    input.objectiveEventIds.includes(e.eventId) &&
                    e.slots.some(
                      (slot) =>
                        !slot.physicalIds.some((id) => state[slot.zone].includes(id)) &&
                        slot.physicalIds.includes(physicalId),
                    ),
                );
                return needed
                  ? 2
                  : turn!.manaPrograms.has(physicalId) || programs.has(physicalId)
                    ? 1
                    : 0;
              })
            : enumerateBoundSelectionChoices(observed, operation, input.budget.maximumEdges),
        actions = [];
      for (const choice of choices) {
        spend();
        const next = selection!.executor.applyKnownStep(state as SelectionAccessState, ref, index, {
          knownTopCount: top,
          ...choice,
        });
        actions.push(
          selectionChoice(
            id,
            {
              kind: "selection-choice",
              physicalId: source,
              definitionId: ref.definitionId,
              index,
              ...choice,
            },
            next.state,
            next.knownTopCount,
            source,
            index + 1,
          ),
        );
      }
      return { id, kind: "decision", actions };
    });
  }

  function resolveTopSelection(state: AccessWindowState, top: number, physicalId: string): string {
    const program = topSelection!.programs.get(physicalId)!,
      ref = { physicalId, definitionId: program.source.definitionId },
      due = Math.min(program.lookCount, state.library.length);
    return observeScheduledPrefix(
      state,
      top,
      due,
      "top-selection-observe",
      physicalId,
      (observed, knownTop) =>
        intern({ stage: "top-selection-choice", source: physicalId }, observed, knownTop, (id) => {
          const choices = enumerateTopSelectionChoices(
              observed.library.slice(0, due),
              Math.min(program.keepCount, due),
              input.budget.maximumEdges,
            ),
            actions = [];
          for (const choice of choices) {
            spend();
            const next = topSelection!.executor.resolve(observed as TopSelectionState, ref, {
                knownTopCount: knownTop,
                ...choice,
              }),
              selected = action(
                { kind: "top-selection-choice", ...ref, ...choice },
                decide(next.state, next.knownTopCount),
              );
            selectionChoiceProgress.set(
              JSON.stringify([id, selected.actionId]),
              selectionProgress(next.state, next.knownTopCount),
            );
            actions.push(selected);
          }
          return { id, kind: "decision", actions };
        }),
    );
  }
  function observeScheduledPrefix(
    state: AccessWindowState,
    top: number,
    due: number,
    stage: string,
    source: string,
    resume: (state: AccessWindowState, top: number) => string,
  ): string {
    const normalized = normalizeSelectionLibraryKnowledge(state as SelectionAccessState, top);
    state = normalized.state;
    top = normalized.knownTopCount;
    if (top >= due) return resume(state, top);
    return intern({ stage, source }, state, top, (id) => {
      const groups = new Map<string, string[]>();
      for (const physicalId of selectionLibraryView(state as SelectionAccessState, top)
        .unknownPhysicalIds) {
        const key = classes.get(physicalId)!;
        groups.set(key, [...(groups.get(key) ?? []), physicalId]);
      }
      return {
        id,
        kind: "chance",
        outcomes: [...groups]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([key, members]) => {
            const take = () => {
              spend();
              const next = copy(state),
                physicalId = [...members].sort()[0];
              next.library = [
                ...state.library.slice(0, top),
                physicalId,
                ...state.library.slice(top).filter((id) => id !== physicalId),
              ];
              next.knownPhysicalIds = [...new Set([...next.knownPhysicalIds, physicalId])].sort();
              return observeScheduledPrefix(next, top + 1, due, stage, source, resume);
            };
            return {
              weight: members.length,
              target: chanceDemand ? deferredChanceSuccessor(id, key, state, take) : take(),
            };
          }),
      };
    });
  }
  function enterScheduledPhase(
    initial: AccessWindowState,
    top: number,
    stage: ScheduledDrawStage,
    naturalDue: number,
  ): string {
    const state = copy(initial) as ScheduledClockState;
    if (stage === "upkeep") {
      state.scheduledHistoryTurn = state.turn;
      state.scheduledDrawHistory = [];
      state.scheduledFiredTurn = state.turn;
      state.scheduledFiredEvents = [];
    }
    state.scheduledPhase = {
      stage,
      naturalDue,
      pending: [...scheduled!.programs]
        .filter(
          ([id, p]) =>
            p.stage === stage &&
            state.battlefield.includes(id) &&
            state.permanents[id].enteredTurn < state.turn,
        )
        .map(([id]) => id)
        .sort(),
    };
    return continueScheduledPhase(state, top);
  }
  function continueScheduledPhase(state: AccessWindowState, top: number): string {
    const current = state as ScheduledClockState,
      clock = current.scheduledPhase!;
    if (!clock.pending.length) {
      if (clock.stage === "upkeep") {
        if (!clock.naturalDue) return enterScheduledPhase(state, top, "first-main", 0);
        const next = copy(state) as ScheduledClockState;
        next.scheduledPhase = { stage: "natural-draw", pending: [], naturalDue: 0 };
        return draw(next, top, clock.naturalDue, null, -2);
      }
      if (clock.stage === "draw-step") return enterScheduledPhase(state, top, "first-main", 0);
      if (clock.stage === "first-main") {
        const next = copy(state) as ScheduledClockState;
        next.scheduledPhase = { stage: "main", pending: [], naturalDue: 0 };
        return decide(next, top);
      }
      fail("Unknown scheduled stage continuation");
    }
    return intern({ stage: "scheduled-trigger-order" }, state, top, (id) => ({
      id,
      kind: "decision",
      actions: clock.pending.map((physicalId) => {
        spend();
        const p = scheduled!.programs.get(physicalId)!,
          next = copy(state) as ScheduledClockState;
        next.scheduledPhase = {
          ...clock,
          pending: clock.pending.filter((id) => id !== physicalId),
        };
        const ref = { physicalId, definitionId: p.source.definitionId },
          started = scheduled!.executor.beginTrigger(next, ref, {
            stage: clock.stage as ScheduledDrawStage,
            turn: next.turn,
          });
        if (started.transitions.length !== 1)
          fail("Scheduled queue and bound trigger eligibility disagree");
        return action(
          { kind: "scheduled-trigger", ...ref },
          resolveScheduledTrigger(started.transitions[0].state, top, physicalId, 0),
        );
      }),
    }));
  }
  function finishScheduled(state: AccessWindowState, top: number, source: string): string {
    const p = scheduled!.programs.get(source)!,
      done = scheduled!.executor.finishTrigger(state as ScheduledDrawState, {
        physicalId: source,
        definitionId: p.source.definitionId,
      });
    return done.lostAfterResolution
      ? terminal(done.state, top, true)
      : continueScheduledPhase(done.state, top);
  }
  function perCardChoices(state: AccessWindowState, top: number, source: string): string {
    const p = scheduled!.programs.get(source)!,
      ref = { physicalId: source, definitionId: p.source.definitionId },
      due = Math.min(p.perCardProgram!.additionalDraws, state.library.length);
    return observeScheduledPrefix(
      state,
      top,
      due,
      "scheduled-per-card-observe",
      source,
      (observed, known) =>
        intern({ stage: "scheduled-per-card-choice", source }, observed, known, (id) => {
          const history = (observed as ScheduledClockState).scheduledDrawHistory ?? [],
            eligible = [
              ...new Set([
                ...observed.hand.filter((id) => history.includes(id)),
                ...observed.library.slice(0, due),
              ]),
            ],
            priority = (physicalId: string) =>
              input.events.some(
                (e) =>
                  input.objectiveEventIds.includes(e.eventId) &&
                  e.slots.some((slot) => slot.physicalIds.includes(physicalId)),
              )
                ? 2
                : turn!.manaPrograms.has(physicalId) || programs.has(physicalId)
                  ? 1
                  : 0;
          const count = Math.min(p.perCardProgram!.chosenCards, eligible.length);
          if (count > 2) fail("Declared per-card proposal policy supports at most two choices");
          const ranked = eligible.map((physicalId, index) => ({
              physicalId,
              index,
              rank: priority(physicalId),
            })),
            low = [...ranked]
              .sort((a, b) => a.rank - b.rank || a.index - b.index)
              .map((r) => r.physicalId),
            high = [...ranked]
              .sort((a, b) => b.rank - a.rank || a.index - b.index)
              .map((r) => r.physicalId),
            pairs = [
              ...new Map(
                [eligible.slice(0, count), low.slice(0, count), high.slice(0, count)].map((ids) => [
                  hash(ids),
                  ids,
                ]),
              ).values(),
            ],
            choices = new Map<
              string,
              Array<{ physicalId: string; action: "pay-life" | "return-top" }>
            >();
          for (const pair of pairs)
            for (const ids of count === 2 ? [pair, [...pair].reverse()] : [pair])
              for (let mask = 0; mask < 2 ** count; mask++) {
                const cards = ids.map((physicalId, index) => ({
                  physicalId,
                  action: ((mask >> index) & 1 ? "pay-life" : "return-top") as
                    "pay-life" | "return-top",
                }));
                if (
                  cards.filter((c) => c.action === "pay-life").length *
                    p.perCardProgram!.lifePerKeptCard >
                  observed.life
                )
                  continue;
                choices.set(hash(cards), cards);
              }
          const actions = [...choices.values()].map((cards) => {
            spend();
            const next = scheduled!.executor.resolvePerCardChoice(
                observed as ScheduledDrawState,
                ref,
                { knownTopCount: known, choice: { draw: true, cards } },
              ),
              selected = action(
                { kind: "scheduled-per-card", physicalId: source, cards },
                finishScheduled(next.state, next.knownTopCount, source),
              );
            return scheduledRank(id, selected, [
              next.state.life > remainingScheduledLoss(next.state) ? 1 : 0,
              actualGoalProgress(next.state),
              next.state.life,
              ...selectionProgress(next.state, next.knownTopCount),
            ]);
          });
          if (actions.length > input.budget.maximumEdges)
            fail("Scheduled per-card proposal capacity exceeded");
          return { id, kind: "decision", actions };
        }),
    );
  }
  function resolveScheduledTrigger(
    state: AccessWindowState,
    top: number,
    source: string,
    index: number,
  ): string {
    const p = scheduled!.programs.get(source)!,
      ref = { physicalId: source, definitionId: p.source.definitionId };
    if (p.kind === "per-card")
      return intern({ stage: "scheduled-optional-draw", source }, state, top, (id) => ({
        id,
        kind: "decision",
        actions: [false, true].map((take) => {
          spend();
          const target = take
              ? perCardChoices(state, top, source)
              : (() => {
                  const next = scheduled!.executor.resolvePerCardChoice(
                    state as ScheduledDrawState,
                    ref,
                    { knownTopCount: top, choice: { draw: false, cards: [] } },
                  );
                  return finishScheduled(next.state, next.knownTopCount, source);
                })(),
            selected = action(
              { kind: "scheduled-optional-draw", physicalId: source, draw: take },
              target,
            ),
            prefer =
              state.library.length >= p.perCardProgram!.additionalDraws &&
              !input.events.some(
                (e) => input.objectiveEventIds.includes(e.eventId) && achieved(e, state),
              );
          return scheduledRank(id, selected, [Number(take === prefer), 0, 0, 0]);
        }),
      }));
    if (index === p.instructions.length) return finishScheduled(state, top, source);
    const step = p.instructions[index];
    if (step.operation === "lose-life") {
      const next = scheduled!.executor.applyKnownStep(state as ScheduledDrawState, ref, index, {
        knownTopCount: top,
      });
      return resolveScheduledTrigger(next.state, next.knownTopCount, source, index + 1);
    }
    const due = Math.min(step.count, state.library.length);
    return observeScheduledPrefix(
      state,
      top,
      due,
      "scheduled-fixed-observe",
      source,
      (observed, known) => {
        const next = scheduled!.executor.applyKnownStep(
          observed as ScheduledDrawState,
          ref,
          index,
          { knownTopCount: known },
        );
        return resolveScheduledTrigger(next.state, next.knownTopCount, source, index + 1);
      },
    );
  }
  function resolveAttachmentDraw(
    state: AccessWindowState,
    top: number,
    physicalId: string,
  ): string {
    const p = attachment!.programs.get(physicalId)!,
      ref = { physicalId, definitionId: p.source.definitionId },
      due = Math.min(p.drawCount, state.library.length);
    return observeScheduledPrefix(
      state,
      top,
      due,
      "attachment-death-draw-observe",
      physicalId,
      (observed, known) => {
        const result = attachment!.executor.resolveKnownDraw(observed as AttachmentDrawState, ref, {
          knownTopCount: known,
        });
        recordScheduledDraw(result.state, result.drawn);
        const done = attachment!.executor.finishUse(result.state, ref);
        return done.lostAfterResolution
          ? terminal(done.state, result.knownTopCount, true)
          : decide(done.state, result.knownTopCount);
      },
    );
  }
  function draw(
    state: AccessWindowState,
    top: number,
    left: number,
    source: string | null,
    instruction: number,
  ): string {
    spend();
    if (selection) {
      const normalized = normalizeSelectionLibraryKnowledge(state as SelectionAccessState, top);
      state = normalized.state;
      top = normalized.knownTopCount;
    }
    if (!left)
      return source === null
        ? scheduled && instruction === -2
          ? enterScheduledPhase(state, top, "draw-step", 0)
          : decide(state, top)
        : resolve(state, top, source, instruction + 1);
    // Remaining observations are a capacity bound, never knowledge of their
    // outcomes. Only collapse an all-zero reward vector: auxiliary events keep
    // their literal draw paths even when the declared objective is impossible.
    if (
      turn?.resourceEquivalence &&
      !programs.size &&
      !topSelection?.programs.size &&
      input.events.length === input.objectiveEventIds.length &&
      input.events.every((event) => !canEverAchieve(event, state, left))
    )
      return terminal(state, top, true);
    if (!state.library.length) return terminal(state, top, true);
    const take = (id: string) => {
      const next = copy(state);
      next.library.splice(next.library.indexOf(id), 1);
      next.hand.push(id);
      if (scheduled) recordScheduledDraw(next, [id]);
      next.knownPhysicalIds = [...new Set([...next.knownPhysicalIds, id])].sort();
      return draw(next, top ? top - 1 : 0, left - 1, source, instruction);
    };
    if (top) return take(state.library[0]);
    return intern({ stage: "draw", left, source, instruction }, state, top, (id) => {
      const groups = new Map<string, string[]>();
      for (const card of selection
        ? selectionLibraryView(state as SelectionAccessState, top).unknownPhysicalIds
        : state.library)
        groups.set(classes.get(card)!, [...(groups.get(classes.get(card)!) ?? []), card]);
      const outcomes = [...groups]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, members]) => ({
          weight: members.length,
          target: chanceDemand
            ? deferredChanceSuccessor(id, key, state, () => take([...members].sort()[0]))
            : take([...members].sort()[0]),
        }));
      if (!turn?.resourceEquivalence) return { id, kind: "chance", outcomes };
      const byTarget = new Map<string, number>();
      for (const outcome of outcomes)
        byTarget.set(outcome.target, (byTarget.get(outcome.target) ?? 0) + outcome.weight);
      return {
        id,
        kind: "chance",
        outcomes: [...byTarget]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([target, weight]) => ({ target, weight })),
      };
    });
  }
  function resolve(state: AccessWindowState, top: number, source: string, index: number): string {
    spend();
    const program = programs.get(source)!;
    if (
      program.schemaVersion === "BoundSelectionAccessProgram@1" ||
      program.schemaVersion === "BoundSelectionAccessProgram@2"
    )
      return resolveSelection(state, top, source, index);
    if (index === program.instructions.length) {
      const next = copy(state);
      next.graveyard.push(source);
      return decide(next, top);
    }
    const step = program.instructions[index];
    if (step.operation === "draw") return draw(state, top, step.count, source, index);
    return intern({ stage: "choice", source, index }, state, top, (id) => {
      const groups = new Map<string, string[]>();
      for (const card of state.hand) {
        const match = matchesAccessHandChoice(step.selector!, facts.get(cards.get(card)!)!, {
          sourceOracleId: program.source.oracleId,
          sourcePhysicalId: source,
          targetPhysicalId: card,
        });
        if (match === null) fail("Unsupported hand selection");
        if (match)
          groups.set(classes.get(card)!, [...(groups.get(classes.get(card)!) ?? []), card]);
      }
      for (const members of groups.values()) members.sort();
      const keys = [...groups.keys()].sort(),
        due = Math.min(
          step.count,
          [...groups.values()].reduce((sum, group) => sum + group.length, 0),
        );
      const actions: Array<{ actionId: string; target: string }> = [];
      function select(pattern: string[], selected: string[]) {
        spend();
        if (pattern.length === due) {
          const next = copy(state);
          next.hand = next.hand.filter((id) => !selected.includes(id));
          if (step.operation === "discard") next.graveyard.push(...selected);
          else next.library.unshift(...selected);
          actions.push(
            action(
              {
                kind: "choose",
                definitionId: step.definitionId,
                locator: step.locator,
                classes: pattern,
              },
              resolve(
                next,
                top + (step.operation === "move-zone" ? selected.length : 0),
                source,
                index + 1,
              ),
            ),
          );
          if (actions.length > (chanceDemand ? input.budget.maximumEdges : 128))
            fail("Access choice action budget exceeded");
          return;
        }
        for (const key of keys) {
          if (step.operation === "discard" && pattern.length && key < pattern[pattern.length - 1])
            continue;
          const used = pattern.filter((item) => item === key).length,
            candidate = groups.get(key)![used];
          if (candidate) select([...pattern, key], [...selected, candidate]);
        }
      }
      select([], []);
      return { id, kind: "decision", actions };
    });
  }
  function activePermission(state: AccessWindowState, physicalId: string) {
    return (state as PermissionState).permissionWindows?.find(
      (window) =>
        window.expiresTurn >= (state as ManaWindowState).turn &&
        window.grant.grantedPhysicalIds.includes(physicalId) &&
        !window.consumedPhysicalIds.includes(physicalId),
    );
  }
  function resolvePermission(
    state: AccessWindowState,
    top: number,
    physicalId: string,
    payment: { mana: AccessWindowState["mana"]; life: number },
    selected: string[] = [],
  ): string {
    const program = turn!.permissionSources!.get(physicalId)!,
      amount = Math.min(program.nominalExileCount, state.library.length);
    if (selected.length === amount) {
      return intern(
        { stage: "permission-grant", physicalId, selected, payment },
        state,
        top,
        (id) => {
          const grantCount = Math.min(program.nominalGrantCount, selected.length),
            alternatives: Array<string[] | null> = [];
          if (program.nominalGrantCount >= program.nominalExileCount) alternatives.push(null);
          else {
            function choose(offset: number, members: string[]) {
              spend();
              if (members.length === grantCount) {
                alternatives.push(members);
                if (alternatives.length > (chanceDemand ? input.budget.maximumEdges : 128))
                  fail("Permission choice budget exceeded");
                return;
              }
              for (
                let index = offset;
                index <= selected.length - (grantCount - members.length);
                index++
              )
                choose(index + 1, [...members, selected[index]]);
            }
            choose(0, []);
          }
          const ready = copy(state);
          ready.library = [...selected, ...state.library.filter((id) => !selected.includes(id))];
          const actions: Array<{ actionId: string; target: string }> = [];
          for (const members of alternatives) {
            const result = (
              chanceDemand ? executeResourceAccessGrantV2 : executeResourceAccessGrant
            )(
              basic,
              ready,
              { physicalId, definitionId: program.definitionId, locator: program.locator },
              {
                turn: (state as ManaWindowState).turn,
                controllerTurn: true,
                stackEmpty: true,
                hasPriority: true,
              },
              members,
              turn!.rules!,
            );
            if (result.unsupported)
              fail("Unsupported shared permission source resolution: " + result.reason);
            for (const row of result.transitions) {
              if (hash([row.state.mana, row.state.life]) !== hash([payment.mana, payment.life]))
                continue;
              const next = row.state as PermissionState;
              if (selection)
                (next as SelectionAccessState).selectionBottomPhysicalIds = (
                  (state as SelectionAccessState).selectionBottomPhysicalIds ?? []
                ).filter((id) => next.library.includes(id));
              next.permissionWindows = [
                ...(next.permissionWindows ?? []),
                {
                  grant: row.grant,
                  consumedPhysicalIds: [],
                  expiresTurn:
                    row.grant.createdTurn +
                    (row.grant.permissionDeadline === "next-controller-turn-end" ? 1 : 0),
                },
              ];
              actions.push(
                action(
                  {
                    kind: "choose",
                    definitionId: program.definitionId,
                    locator: program.locator,
                    classes: (members ?? selected).map((id) => classes.get(id)!),
                  },
                  decide(next, Math.max(0, top - selected.length)),
                ),
              );
            }
          }
          if (!actions.length) fail("Permission source payment or resolution became inconsistent");
          return { id, kind: "decision", actions };
        },
      );
    }
    return intern(
      { stage: "permission-reveal", physicalId, selected, payment },
      state,
      top,
      (id) => {
        const bottom = selection
            ? ((state as SelectionAccessState).selectionBottomPhysicalIds ?? [])
            : [],
          remaining = state.library.filter((id) => !selected.includes(id) && !bottom.includes(id));
        if (selected.length < top)
          return {
            id,
            kind: "chance",
            outcomes: [
              {
                weight: 1,
                target: resolvePermission(state, top, physicalId, payment, [
                  ...selected,
                  state.library[selected.length],
                ]),
              },
            ],
          };
        if (bottom.length && selected.length >= state.library.length - bottom.length)
          return {
            id,
            kind: "chance",
            outcomes: [
              {
                weight: 1,
                target: resolvePermission(state, top, physicalId, payment, [
                  ...selected,
                  bottom[selected.length - (state.library.length - bottom.length)],
                ]),
              },
            ],
          };
        const groups = new Map<string, string[]>();
        for (const member of remaining) {
          const key = classes.get(member)!,
            group = groups.get(key) ?? [];
          group.push(member);
          groups.set(key, group);
        }
        return {
          id,
          kind: "chance",
          outcomes: [...groups]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([key, members]) => ({
              weight: members.length,
              target: chanceDemand
                ? deferredChanceSuccessor(id, key, state, () =>
                    resolvePermission(state, top, physicalId, payment, [
                      ...selected,
                      [...members].sort()[0],
                    ]),
                  )
                : resolvePermission(state, top, physicalId, payment, [
                    ...selected,
                    members.sort()[0],
                  ]),
            })),
        };
      },
    );
  }
  function decide(state: AccessWindowState, top: number): string {
    if (turn && !(state as ManaWindowState).turn)
      return advanceTurn(state as ManaWindowState, top, []);
    if (dynamics)
      state = reconcileDynamicTutorState(
        basic,
        state as DynamicTutorState,
        state as DynamicTutorState,
      );
    if (equipment?.programs.size)
      state = equipment.executor.settleAttachments(state as EquipmentProtectionState);
    if (
      turn?.resourceEquivalence &&
      input.events
        .filter((event) => input.objectiveEventIds.includes(event.eventId))
        .every((event) => !canEverAchieve(event, state))
    )
      return terminal(state, top);
    // Stop wins every tie. If the union is already true, later optional casts
    // cannot improve its probability beyond one; this is an exact policy prune.
    if (
      input.events.some(
        (event) => input.objectiveEventIds.includes(event.eventId) && achieved(event, state),
      )
    )
      return terminal(state, top);
    if (turn?.resourceEquivalence && !programs.size && !topSelection?.programs.size) {
      // No draws or searches occur within this phase's resource closure.
      // Enumerate deterministic legal resource transitions locally, retaining
      // every reachable reward vector and one real action sequence per vector.
      // Local expansion still consumes the declared compiler-operation budget.
      return intern({ stage: "deterministic-suffix" }, state, top, (id) => {
        const actions = [action({ kind: "stop" }, terminal(state, top))];
        const rewards = new Set([
          hash(
            input.events
              .filter((event) => achieved(event, state))
              .map((event) => event.eventId)
              .sort(),
          ),
        ]);
        // Free tap-only actions commute physically. Ordering is safe before
        // any objective's slots match, or when all reward predicates coincide.
        // Otherwise an earlier first achievement could hide an auxiliary
        // reward vector. Sacrifices and other actions always end the block.
        // Revisit a state when a less restrictive block boundary is found.
        const visited = new Map<
          string,
          {
            afterFree: string;
            achievedEventIds: string[];
            canOrder: boolean;
            demand: AccessWindowState["mana"];
          }
        >();
        type Uses = Extract<Action, { kind: "deterministic-suffix" }>["uses"];
        const boundaries = new Map<
          string,
          { state: ManaWindowState; uses: Uses; pendingDraws: number }
        >();
        const boundaryInputs = new Set<string>();
        const protectedSources = new Set(
          input.events.flatMap((event) => event.slots.flatMap((slot) => slot.physicalIds)),
        );
        const sourceOrder = [...turn.manaPrograms.keys()],
          protectedOrder = [...protectedSources].sort();
        const closureKey = hash({
          sources: sourceOrder.map((source) => ({
            source,
            zone: zones.find((zone) => state[zone].includes(source)),
            permanent: (state as ManaWindowState).permanents[source]
              ? permanentResource(state, source)
              : null,
          })),
          protectedZones: protectedOrder.map((source) =>
            zones.find((zone) => state[zone].includes(source)),
          ),
          mana: state.mana,
          life: state.life,
          phase: state.phase,
          landsPlayedThisTurn: (state as ManaWindowState).landsPlayedThisTurn,
        });
        const resourceFrames: Array<{
          state: ManaWindowState;
          uses: Uses;
          achievedEventIds: string[];
        }> = [];
        function boundary(current: ManaWindowState, uses: Uses) {
          if (current.turn >= turn!.byTurn) return;
          if (
            [...turn!.manaPrograms].some(([source, program]) => {
              if (!current.hand.includes(source) || protectedSources.has(source)) return false;
              const free =
                program.sourceKind === "land"
                  ? !current.landsPlayedThisTurn
                  : program.sourceKind === "permanent" && program.deploymentCost === "{0}";
              if (!free) return false;
              const face = facts
                .get(cards.get(source)!)!
                .faces.find((face) => face.faceIndex === program.faceIndex)!;
              return (
                !face.supertypes.includes("Legendary") ||
                [...turn!.manaPrograms].filter(
                  ([otherSource, other]) =>
                    other.sourceKind !== "ritual" &&
                    facts
                      .get(cards.get(otherSource)!)!
                      .faces.find((candidate) => candidate.faceIndex === other.faceIndex)!.name ===
                      face.name,
                ).length === 1
              );
            })
          )
            return;
          // With no access program or outside effects, an unused land play or
          // truly free permanent only adds future resources and frees hand space.
          // All deployment choices remain in explore(); event-slot cards and
          // name conflicts are excluded from this dominance proof.
          // Cleanup/untap discards floating mana and tap history. Do not repeat
          // identical discard choices for histories with the same next frame.
          const observation = observe(current, top);
          const boundaryKey = hash({
            ...observation,
            manaEquivalence: manaEquivalence({ W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 }),
            landsPlayedThisTurn: 0,
            permanentResources: observation.permanentResources?.map((resource) => ({
              ...resource,
              tapped: false,
              readyToTap: true,
            })),
          });
          if (boundaryInputs.has(boundaryKey)) return;
          boundaryInputs.add(boundaryKey);
          const groups = new Map<string, string[]>();
          for (const physicalId of current.hand) {
            const key = classes.get(physicalId)!;
            groups.set(key, [...(groups.get(key) ?? []), physicalId].sort());
          }
          const due = Math.max(0, current.hand.length - 7);
          // These cards have no transition, selector, payment or event role in
          // the closed grammar. Discarding them first weakly dominates losing
          // a future resource/component; the remaining real choices are kept.
          const inert = current.hand
            .filter((source) => !turn!.manaPrograms.has(source) && !protectedSources.has(source))
            .sort();
          const forced = inert.slice(0, due),
            forcedSet = new Set(forced);
          for (const [key, members] of groups)
            groups.set(
              key,
              members.filter((source) => !forcedSet.has(source)),
            );
          const keys = [...groups.keys()].sort();
          function cleanup(pattern: string[], selected: string[]) {
            spend();
            if (selected.length === due) {
              const prepared = turn!.executor.prepareNextTurn(current, selected);
              if (prepared.unsupported)
                fail("Unsupported deterministic phase boundary: " + prepared.reason);
              for (const next of prepared.transitions) {
                const key = hash([observe(next, top), prepared.pendingNaturalDraws]);
                if (!boundaries.has(key))
                  boundaries.set(key, {
                    state: next,
                    pendingDraws: prepared.pendingNaturalDraws,
                    uses: [
                      ...uses,
                      {
                        action: { kind: "begin-next-turn", discardPhysicalIds: selected },
                        remainingMana: next.mana,
                        life: next.life,
                      },
                    ],
                  });
              }
              return;
            }
            for (const key of keys) {
              if (pattern.length && key < pattern[pattern.length - 1]) continue;
              const physicalId = groups.get(key)![pattern.filter((item) => item === key).length];
              if (physicalId) cleanup([...pattern, key], [...selected, physicalId]);
            }
          }
          cleanup([], forced);
        }
        function explore(
          current: ManaWindowState,
          uses: Extract<Action, { kind: "deterministic-suffix" }>["uses"],
          afterFree = "",
        ) {
          spend();
          const key = hash(observe(current, top));
          const previous = visited.get(key);
          if (previous !== undefined && previous.afterFree <= afterFree) return;
          const assessments = previous
            ? []
            : input.events.map((event) => ({
                eventId: event.eventId,
                ...assessEvent(event, current),
              }));
          const achievedEventIds =
            previous?.achievedEventIds ??
            assessments
              .filter((event) => event.achieved)
              .map((event) => event.eventId)
              .sort();
          const canOrder =
            previous?.canOrder ??
            (interchangeableRewards ||
              !assessments.some(
                (event) => event.slotsMatched && input.objectiveEventIds.includes(event.eventId),
              ));
          const demand = previous?.demand ?? currentPhaseDemand(current);
          visited.set(key, { afterFree, achievedEventIds, canOrder, demand });
          if (previous === undefined)
            resourceFrames.push({ state: current, uses, achievedEventIds });
          if (achievedEventIds.some((event) => input.objectiveEventIds.includes(event))) return;
          const seen = new Set<string>();
          for (const [source, program] of turn!.manaPrograms) {
            const permanent = current.permanents[source];
            const choices = current.hand.includes(source)
              ? (
                  program.sourceKind === "ritual"
                    ? current.phase === "main" || program.instant
                    : current.phase === "main" &&
                      (program.sourceKind !== "land" || !current.landsPlayedThisTurn)
                )
                ? [
                    {
                      kind:
                        program.sourceKind === "ritual"
                          ? ("cast-ritual" as const)
                          : ("deploy" as const),
                      physicalId: source,
                      faceIndex: program.faceIndex,
                    },
                  ]
                : []
              : permanent
                ? program.modes
                    .filter(
                      (mode) =>
                        !mode.tap ||
                        (!permanent.tapped &&
                          (!program.creature ||
                            program.haste ||
                            permanent.controllerSinceTurn < current.turn)),
                    )
                    .map((mode) => ({
                      kind: "activate" as const,
                      physicalId: source,
                      modeId: mode.modeId,
                    }))
                : [];
            for (const use of choices) {
              const mode =
                use.kind === "activate"
                  ? program.modes.find((mode) => mode.modeId === use.modeId)!
                  : null;
              const freeActivation =
                canOrder &&
                mode !== null &&
                mode.tap &&
                !mode.sacrifice &&
                mode.costStrings.every((cost) => /^(?:\{0\})*$/.test(cost));
              // Equal source identities are permitted: tapping and then
              // sacrificing one source need not commute with each other.
              if (
                freeActivation
                  ? source < afterFree || (previous !== undefined && source >= previous.afterFree)
                  : previous !== undefined
              )
                continue;
              const costs = mode
                ? mode.costStrings
                : program.sourceKind === "land"
                  ? []
                  : [program.deploymentCost!];
              if (!canPay(costs, current)) continue;
              spend();
              const result = turn!.executor.execute(current, use);
              if (result.unsupported)
                fail("Unsupported deterministic suffix transition: " + result.reason);
              for (const next of result.transitions) {
                if (
                  !turn?.permanentTutors &&
                  use.kind === "activate" &&
                  !program.modes.find((mode) => mode.modeId === use.modeId)!.sacrifice &&
                  next.life === current.life &&
                  MANA_COLORS.every(
                    (color) =>
                      Math.min(next.mana[color], demand[color]) ===
                      Math.min(current.mana[color], demand[color]),
                  )
                )
                  continue;
                const successor = hash([observe(next, top), freeActivation ? source : ""]);
                if (seen.has(successor)) continue;
                seen.add(successor);
                explore(
                  next,
                  [...uses, { action: use, remainingMana: next.mana, life: next.life }],
                  freeActivation ? source : "",
                );
              }
            }
          }
        }
        const cached = closureCache.get(closureKey);
        if (cached) {
          resourceClosureCache.hits++;
          closureCache.delete(closureKey);
          closureCache.set(closureKey, cached);
          for (const shape of cached) {
            spend();
            const current = copy(state) as ManaWindowState;
            for (const zone of zones)
              if (zone !== "library")
                current[zone] = current[zone].filter((source) => !turn.manaPrograms.has(source));
            current.permanents = {};
            for (let index = 0; index < sourceOrder.length; index++) {
              const source = sourceOrder[index],
                zone = shape.sourceZones[index];
              if (zone !== "library") current[zone].push(source);
              if (zone === "battlefield") {
                const prior = (state as ManaWindowState).permanents[source];
                current.permanents[source] = {
                  faceIndex: shape.permanents[source].faceIndex,
                  enteredTurn: prior?.enteredTurn ?? current.turn,
                  controllerSinceTurn: prior?.controllerSinceTurn ?? current.turn,
                  tapped: shape.permanents[source].tapped,
                };
              }
            }
            current.mana = { ...shape.mana };
            current.life = shape.life;
            current.landsPlayedThisTurn = shape.landsPlayedThisTurn;
            resourceFrames.push({
              state: current,
              uses: shape.uses,
              achievedEventIds: shape.achievedEventIds,
            });
          }
        } else {
          resourceClosureCache.computations++;
          explore(state as ManaWindowState, []);
          if (
            resourceFrames.length <= RESOURCE_EQUIVALENCE_POLICY.localClosureCache.maximumShapes
          ) {
            const shapes = resourceFrames.map(({ state: current, uses, achievedEventIds }) => ({
              sourceZones: sourceOrder.map((source) =>
                zones.find((zone) => current[zone].includes(source))!,
              ),
              mana: current.mana,
              life: current.life,
              landsPlayedThisTurn: current.landsPlayedThisTurn,
              uses,
              achievedEventIds,
              permanents: Object.fromEntries(
                Object.entries(current.permanents).map(([source, permanent]) => [
                  source,
                  { faceIndex: permanent.faceIndex, tapped: permanent.tapped },
                ]),
              ),
            }));
            while (
              closureCache.size >= RESOURCE_EQUIVALENCE_POLICY.localClosureCache.maximumEntries ||
              resourceClosureCache.storedShapes + shapes.length >
                RESOURCE_EQUIVALENCE_POLICY.localClosureCache.maximumShapes
            ) {
              spend();
              const [oldKey, oldShapes] = closureCache.entries().next().value!;
              closureCache.delete(oldKey);
              resourceClosureCache.storedShapes -= oldShapes.length;
              resourceClosureCache.evictions++;
            }
            closureCache.set(closureKey, shapes);
            resourceClosureCache.storedShapes += shapes.length;
          }
        }
        let immediateObjective = false;
        const pendingBoundaries: typeof resourceFrames = [];
        for (const { state: current, uses, achievedEventIds: achievedIds } of resourceFrames) {
          spend();
          const reward = hash(achievedIds);
          if (!rewards.has(reward)) {
            rewards.add(reward);
            actions.push(action({ kind: "deterministic-suffix", uses }, terminal(current, top)));
            if (actions.length > (chanceDemand ? input.budget.maximumEdges : 128))
              fail("Deterministic suffix action budget exceeded");
          }
          if (achievedIds.some((event) => input.objectiveEventIds.includes(event)))
            immediateObjective = true;
          else pendingBoundaries.push({ state: current, uses, achievedEventIds: achievedIds });
        }
        // A local legal witness already makes the union certain. Future chance
        // branches cannot improve it; retain all local reward choices under the
        // same observed policy rather than expanding an irrelevant later draw.
        if (immediateObjective) return { id, kind: "decision", actions };
        for (const { state: current, uses } of pendingBoundaries) boundary(current, uses);
        const unprotected = [...turn.manaPrograms.keys()].filter(
          (source) => !protectedSources.has(source),
        );
        const frames = [...boundaries.values()].map((boundary, index) => ({
          ...boundary,
          index,
          protectedZones: hash(
            protectedOrder.map((source) =>
              zones.find((zone) => boundary.state[zone].includes(source)),
            ),
          ),
          resources: unprotected.map((source) =>
            boundary.state.battlefield.includes(source)
              ? 2
              : boundary.state.hand.includes(source)
                ? 1
                : 0,
          ),
        }));
        const frontier = maximalIntegerResourceIndices(
          frames.map((frame) => [frame.state.life, ...frame.resources]),
          frames.map((frame) => frame.protectedZones),
          spend,
        );
        for (const index of frontier) {
          const next = frames[index];
          // After cleanup and untap, extra unprotected sources can be ignored
          // or used later; this grammar has no forced permanent/hand effects.
          // A source sacrificed to deploy another is a genuine tradeoff, so
          // its lower availability prevents that frame from dominating.
          actions.push(
            action(
              { kind: "deterministic-suffix", uses: next.uses },
              draw(next.state, top, next.pendingDraws, null, -2),
            ),
          );
          if (actions.length > (chanceDemand ? input.budget.maximumEdges : 128))
            fail("Deterministic phase boundary action budget exceeded");
        }
        return { id, kind: "decision", actions };
      });
    }
    return intern({ stage: "opportunity" }, state, top, (id) => {
      const actions = [action({ kind: "stop" }, terminal(state, top))];
      if (topSelection)
        for (const [physicalId, p] of topSelection.programs) {
          if (state.hand.includes(physicalId)) {
            const ref = { physicalId, definitionId: p.source.definitionId };
            for (const row of topSelection.executor.beginUse(state as TopSelectionState, ref)
              .transitions) {
              spend();
              actions.push(
                action(
                  {
                    kind: "top-selection-cast",
                    ...ref,
                    remainingMana: row.state.mana,
                    life: row.state.life,
                  },
                  resolveTopSelection(row.state, top, physicalId),
                ),
              );
            }
          }
        }
      if (equipment) {
        const current = state as EquipmentProtectionState,
          { protectionPreparationHistory: _history, ...observed } = observe(state, top),
          fingerprint = hash(observed),
          history = [...(current.protectionPreparationHistory ?? []), fingerprint];
        for (const [physicalId] of equipment.programs) {
          if (state.hand.includes(physicalId))
            for (const row of equipment.executor.deploy(current, { physicalId }).transitions) {
              spend();
              actions.push(
                action(
                  {
                    kind: "equipment-deploy",
                    physicalId,
                    remainingMana: row.state.mana,
                    life: row.state.life,
                  },
                  decide(row.state, top),
                ),
              );
            }
          if (state.battlefield.includes(physicalId))
            for (const targetPhysicalId of state.battlefield) {
              const f = facts.get(cards.get(targetPhysicalId)!)!,
                p = (state as ManaWindowState).permanents[targetPhysicalId];
              if (!f.faces.find((f) => f.faceIndex === p.faceIndex)!.cardTypes.includes("Creature"))
                continue;
              for (const row of equipment.executor.equip(current, { physicalId, targetPhysicalId })
                .transitions) {
                spend();
                const { protectionPreparationHistory: _prior, ...nextObserved } = observe(
                  row.state,
                  top,
                );
                if (history.includes(hash(nextObserved))) continue;
                row.state.protectionPreparationHistory = history;
                actions.push(
                  action(
                    {
                      kind: "equipment-equip",
                      physicalId,
                      targetPhysicalId,
                      remainingMana: row.state.mana,
                      life: row.state.life,
                    },
                    decide(row.state, top),
                  ),
                );
              }
            }
          if (actions.length > input.budget.maximumEdges)
            fail("Equipment preparation action capacity exceeded");
        }
      }
      if (attachment)
        for (const [physicalId, p] of attachment.programs) {
          const ref = { physicalId, definitionId: p.source.definitionId };
          if (state.hand.includes(physicalId))
            for (const next of attachment.executor.deploy(state as AttachmentDrawState, ref)
              .transitions) {
              spend();
              actions.push(
                action(
                  {
                    kind: "attachment-deploy",
                    ...ref,
                    remainingMana: next.state.mana,
                    life: next.state.life,
                  },
                  decide(next.state, top),
                ),
              );
            }
          if (state.battlefield.includes(physicalId) && state.library.length >= p.drawCount)
            for (const [targetPhysicalId, mana] of turn!.manaPrograms) {
              if (!mana.creature || !state.battlefield.includes(targetPhysicalId)) continue;
              if (
                equipment?.executor.inspectProtection(state as EquipmentProtectionState, {
                  targetPhysicalId,
                  threatIsTargeted: true,
                  threatController: "you",
                }).protected
              )
                continue;
              const reason = attachment.executor.targetReason(
                state as AttachmentDrawState,
                targetPhysicalId,
                p,
              );
              if (reason?.startsWith("unsupported-"))
                fail("Unsupported declared equipment target: " + reason);
              if (reason) continue;
              for (const next of attachment.executor.prepareDeathDraw(
                state as AttachmentDrawState,
                { ...ref, targetPhysicalId },
              ).transitions) {
                spend();
                actions.push(
                  action(
                    {
                      kind: "attachment-equip",
                      ...ref,
                      targetPhysicalId,
                      remainingMana: next.state.mana,
                      life: next.state.life,
                    },
                    resolveAttachmentDraw(next.state, top, physicalId),
                  ),
                );
              }
            }
          if (actions.length > input.budget.maximumEdges)
            fail("Attachment source action capacity exceeded");
        }
      if (scheduled)
        for (const [physicalId, p] of scheduled.programs) {
          if (!state.hand.includes(physicalId)) continue;
          for (const next of scheduled.executor.deploy(state as ScheduledDrawState, {
            physicalId,
            definitionId: p.source.definitionId,
          }).transitions) {
            spend();
            actions.push(
              action(
                {
                  kind: "scheduled-deploy",
                  physicalId,
                  definitionId: p.source.definitionId,
                  remainingMana: next.state.mana,
                  life: next.state.life,
                },
                decide(next.state, top),
              ),
            );
            if (actions.length > input.budget.maximumEdges)
              fail("Scheduled deployment action capacity exceeded");
          }
        }
      if (
        turn?.resourceEquivalence &&
        state.phase === "main" &&
        !(state as ManaWindowState).landsPlayedThisTurn
      ) {
        const lands = [...turn.manaPrograms].filter(([, program]) => program.sourceKind === "land");
        const handLands = lands.filter(([physicalId]) => state.hand.includes(physicalId));
        const targeted = new Set(
          input.events.flatMap((event) => event.slots.flatMap((slot) => slot.physicalIds)),
        );
        const noExchange = [...programs.values()].every((program) =>
          program.instructions.every((step) => step.operation === "draw"),
        );
        const noDrawActions = programs.size === 0 && !topSelection?.programs.size;
        const equivalentFutureLands =
          new Set(lands.map(([, program]) => hash(behavior(program)))).size <= 1;
        const relevant = noDrawActions ? handLands : lands;
        const legalReorder =
          !topSelection?.programs.size &&
          noExchange &&
          (noDrawActions || equivalentFutureLands) &&
          handLands.length > 0 &&
          relevant.every(
            ([physicalId, program]) =>
              !targeted.has(physicalId) &&
              !programs.has(physicalId) &&
              (() => {
                const face = facts
                  .get(cards.get(physicalId)!)!
                  .faces.find((face) => face.faceIndex === program.faceIndex)!;
                // The closed grammar cannot copy or rename permanents. A unique
                // legendary name therefore cannot introduce a legend-rule choice.
                return (
                  !face.supertypes.includes("Legendary") ||
                  [...turn.manaPrograms].filter(
                    ([otherId, other]) =>
                      other.sourceKind !== "ritual" &&
                      facts
                        .get(cards.get(otherId)!)!
                        .faces.find((candidate) => candidate.faceIndex === other.faceIndex)!
                        .name === face.name,
                  ).length === 1
                );
              })(),
          );
        if (legalReorder) {
          // In this closed action grammar, an unneeded free land can be played
          // before the remaining actions. No hand exchange can need its card,
          // and no later draw can offer a competing land use. Keep Stop for ties.
          const choices = new Map<string, (typeof actions)[number]>();
          for (const [physicalId, program] of handLands) {
            const resolution = turn.executor.execute(state as ManaWindowState, {
              kind: "deploy",
              physicalId,
              faceIndex: program.faceIndex,
            });
            if (resolution.unsupported)
              fail("Unsupported reordered land transition: " + resolution.reason);
            for (const next of resolution.transitions) {
              const target = decide(next, top);
              if (!choices.has(target))
                choices.set(
                  target,
                  action(
                    {
                      kind: "mana-resource",
                      sourceClass: classes.get(physicalId)!,
                      operation: "deploy",
                      mode: { behavior: behavior(program), permanent: null },
                      remainingMana: next.mana,
                      life: next.life,
                    },
                    target,
                  ),
                );
            }
          }
          if (choices.size)
            return { id, kind: "decision", actions: [...actions, ...choices.values()] };
        }
      }
      for (const source of input.sources) {
        const program = programs.get(source.physicalId)!;
        if (
          !state.hand.includes(source.physicalId) ||
          (state.phase === "response" && !program.canRespond)
        )
          continue;
        if (program.schemaVersion === "BoundSelectionAccessProgram@2") {
          const maximum = Math.min(
            state.library.length,
            Object.values(state.mana).reduce((n, v) => n + v, 0),
          );
          for (let chosenX = 0; chosenX <= maximum; chosenX++) {
            const modalChoice: ModalSelectionChoice = {
              chosenX,
              selectedOptionLines: [...program.modal.selectedOptionLines],
              beneficiary: "you",
              graveyardTargets: [],
            };
            for (const next of (
              selection!.executor as ReturnType<typeof createBoundSelectionAccessExecutorV2>
            ).beginUse(state, { ...source, buyback: false, modalChoice }).transitions) {
              spend();
              actions.push(
                action(
                  {
                    kind: "selection-cast",
                    ...source,
                    buyback: false,
                    modalChoice,
                    remainingMana: next.state.mana,
                    life: next.state.life,
                  },
                  resolve(next.state, top, source.physicalId, 0),
                ),
              );
              if (actions.length > input.budget.maximumEdges)
                fail("Modal selection casting action budget exceeded");
            }
          }
          continue;
        }
        if (program.schemaVersion === "BoundSelectionAccessProgram@1") {
          for (const buyback of program.buybackCost ? [false, true] : [false])
            for (const next of selection!.executor.beginUse(state as SelectionAccessState, {
              ...source,
              buyback,
            }).transitions) {
              spend();
              actions.push(
                action(
                  {
                    kind: "selection-cast",
                    ...source,
                    buyback,
                    remainingMana: next.state.mana,
                    life: next.state.life,
                  },
                  resolve(next.state, top, source.physicalId, 0),
                ),
              );
              if (actions.length > input.budget.maximumEdges)
                fail("Selection casting action budget exceeded");
            }
          continue;
        }
        const payments = payWindowCosts(
          {
            hand: {},
            battlefield: {},
            command: {},
            graveyard: {},
            tapped: {},
            mana: state.mana,
            life: state.life,
          },
          [program.printedManaCost],
        );
        for (const payment of payments) {
          const next = copy(state);
          next.hand = next.hand.filter((id) => id !== source.physicalId);
          next.mana = payment.mana;
          next.life = payment.life;
          actions.push(
            action(
              { kind: "cast", ...source, remainingMana: payment.mana, life: payment.life },
              resolve(next, top, source.physicalId, 0),
            ),
          );
          if (actions.length > (chanceDemand ? input.budget.maximumEdges : 128))
            fail("Access casting action budget exceeded");
        }
      }
      if (turn?.permissionSources)
        for (const [physicalId, program] of turn.permissionSources) {
          if (!state.hand.includes(physicalId) || (state.phase !== "main" && !program.instant))
            continue;
          for (const payment of payWindowCosts(
            {
              hand: {},
              battlefield: {},
              command: {},
              graveyard: {},
              tapped: {},
              mana: state.mana,
              life: state.life,
            },
            [program.printedManaCost],
          )) {
            actions.push(
              action(
                {
                  kind: "cast-permission-source",
                  physicalId,
                  definitionId: program.definitionId,
                  locator: program.locator,
                  remainingMana: payment.mana,
                  life: payment.life,
                },
                resolvePermission(state, top, physicalId, payment),
              ),
            );
            if (actions.length > (chanceDemand ? input.budget.maximumEdges : 128))
              fail("Shared permission casting action budget exceeded");
          }
        }
      if (turn?.tutorSources)
        for (const [physicalId, program] of turn.tutorSources) {
          if (
            !state.hand.includes(physicalId) ||
            (state.phase === "response" && !program.canRespond)
          )
            continue;
          const representatives = new Map<string, string>();
          for (const target of [...state.library].sort()) {
            spend();
            if (!program.candidateOracleIds.includes(cards.get(target)!)) continue;
            const key = hash({
              class: classes.get(target),
              observed: state.knownPhysicalIds.includes(target),
            });
            if (!representatives.has(key)) representatives.set(key, target);
          }
          const targets: Array<string | null> = [...representatives.values()];
          if (program.restricted || !targets.length) targets.push(null);
          for (const target of targets) {
            spend();
            const result = turn.tutorExecutor
              ? turn.tutorExecutor.execute(
                  state,
                  { physicalId, definitionId: program.definitionId },
                  target,
                )
              : (turn.tutorVersion === 2 ? executeBoundTutorUseV2 : executeBoundTutorUse)(
                  basic,
                  state,
                  { physicalId, definitionId: program.definitionId },
                  target,
                );
            if (result.unsupported) fail("Unsupported bound tutor resolution: " + result.reason);
            for (const transition of result.transitions) {
              spend();
              actions.push(
                action(
                  {
                    kind: "tutor-search",
                    physicalId,
                    definitionId: program.definitionId,
                    targetPhysicalId: target,
                    remainingMana: transition.state.mana,
                    life: transition.state.life,
                    knownTopCount: transition.knownTopCount,
                  },
                  decide(
                    selection ? resetSelectionLibraryKnowledge(transition.state) : transition.state,
                    transition.knownTopCount,
                  ),
                ),
              );
              if (actions.length > (lazyRanking ? input.budget.maximumEdges : 128))
                fail("Tutor search action budget exceeded; no partial source model");
            }
          }
        }
      if (additional)
        for (const [physicalId, program] of additional.programs) {
          if (
            !state.hand.includes(physicalId) ||
            (state.phase === "response" && !program.canRespond)
          )
            continue;
          const targets: Array<string | null> = state.library.length
            ? [...state.library].sort()
            : [null];
          for (const sacrificePhysicalId of [...state.battlefield].sort()) {
            const fodder = facts.get(cards.get(sacrificePhysicalId)!)!,
              permanent = (state as ManaWindowState).permanents[sacrificePhysicalId];
            if (
              !fodder.faces
                .find((face) => face.faceIndex === permanent.faceIndex)!
                .cardTypes.includes("Creature")
            )
              continue;
            const destinations: Array<"graveyard" | "command" | undefined> =
              fodder.zone === "command" ? ["graveyard", "command"] : [undefined];
            for (const sacrificeDestination of destinations)
              for (const targetPhysicalId of targets) {
                spend();
                const result = additionalExecutor!.execute(
                  state as ManaWindowState,
                  { physicalId, definitionId: program.definitionId },
                  {
                    sacrificePhysicalId,
                    targetPhysicalId,
                    ...(sacrificeDestination ? { sacrificeDestination } : {}),
                  },
                );
                if (result.unsupported)
                  fail("Unsupported additional tutor resolution: " + result.reason);
                for (const next of result.transitions) {
                  spend();
                  actions.push(
                    action(
                      {
                        kind: "additional-tutor-search",
                        physicalId,
                        definitionId: program.definitionId,
                        sacrificePhysicalId,
                        ...(sacrificeDestination ? { sacrificeDestination } : {}),
                        targetPhysicalId,
                        remainingMana: next.state.mana,
                        life: next.state.life,
                      },
                      decide(
                        selection ? resetSelectionLibraryKnowledge(next.state) : next.state,
                        next.knownTopCount,
                      ),
                    ),
                  );
                  if (actions.length > input.budget.maximumEdges)
                    fail("Additional tutor action budget exceeded; no partial source model");
                }
              }
          }
        }
      if (dynamics)
        for (const proposal of dynamics.propose(state as DynamicTutorState, spend)) {
          const rawNext = proposal.transition,
            next =
              selection && rawNext.shuffleEvents.length
                ? { ...rawNext, state: resetSelectionLibraryKnowledge(rawNext.state) }
                : rawNext;
          actions.push(
            action(
              {
                kind: "dynamic-tutor-use",
                sourceAction: proposal.action,
                remainingMana: next.state.mana,
                life: next.state.life,
                programHash: proposal.program.programHash,
              },
              decide(
                selection && next.knownTopCount !== null
                  ? resetSelectionLibraryKnowledge(next.state)
                  : next.state,
                next.knownTopCount ?? top,
              ),
            ),
          );
          if (actions.length > (chanceDemand ? input.budget.maximumEdges : 128))
            fail("Dynamic source action budget exceeded; no partial model");
        }
      if (turn?.permanentTutors)
        for (const [physicalId, program] of turn.permanentTutors.programs) {
          const operation =
            state.hand.includes(physicalId) || state.command.includes(physicalId)
              ? ("deploy" as const)
              : state.battlefield.includes(physicalId) && program.sourceMode === "activated"
                ? ("activate" as const)
                : null;
          if (!operation) continue;
          const discards: Array<string | undefined> = [];
          if (operation === "activate" && program.discardCost) {
            const seen = new Set<string>();
            for (const id of [...state.hand].sort()) {
              if (!program.discardCandidates.includes(cards.get(id)!)) continue;
              const key = classes.get(id)!;
              if (!seen.has(key)) {
                seen.add(key);
                discards.push(id);
              }
            }
          } else discards.push(undefined);
          for (const discardPhysicalId of discards) {
            spend();
            const prepared = turn.permanentTutors.executor.prepare(state as PermanentTutorState, {
              kind: operation,
              physicalId,
              definitionId: program.definitionId,
              ...(discardPhysicalId ? { discardPhysicalId } : {}),
            });
            if (prepared.unsupported)
              fail("Unsupported permanent tutor transition: " + prepared.reason);
            for (const row of prepared.rows) {
              const target = row.search
                ? intern(
                    {
                      stage: "permanent-tutor-search",
                      physicalId,
                      programHash: program.programHash,
                    },
                    row.state,
                    top,
                    (id) => {
                      const options: Array<{ physicalId: string | null; performSearch: boolean }> =
                          [],
                        groups = new Set<string>();
                      for (const member of [...row.state.library].sort()) {
                        spend();
                        if (!program.candidateOracleIds.includes(cards.get(member)!)) continue;
                        const key = classes.get(member)!;
                        if (!groups.has(key)) {
                          groups.add(key);
                          options.push({ physicalId: member, performSearch: true });
                        }
                      }
                      if (program.restricted || !options.length)
                        options.push({ physicalId: null, performSearch: true });
                      if (program.optionalSearch)
                        options.push({ physicalId: null, performSearch: false });
                      const choices: Array<{ actionId: string; target: string }> = [];
                      for (const option of options) {
                        const resolved = row.search!.resolve({
                          targetPhysicalId: option.physicalId,
                          performSearch: option.performSearch,
                        });
                        if (resolved.unsupported)
                          fail("Unsupported permanent tutor search: " + resolved.reason);
                        for (const next of resolved.transitions)
                          choices.push(
                            action(
                              {
                                kind: "permanent-tutor-search",
                                physicalId,
                                targetPhysicalId: option.physicalId,
                                performSearch: option.performSearch,
                              },
                              decide(
                                selection && next.knownTopCount !== null
                                  ? resetSelectionLibraryKnowledge(next.state)
                                  : next.state,
                                next.knownTopCount ?? top,
                              ),
                            ),
                          );
                      }
                      if (choices.length > (chanceDemand ? input.budget.maximumEdges : 128))
                        fail("Permanent tutor target choice budget exceeded; no partial model");
                      return { id, kind: "decision", actions: choices };
                    },
                  )
                : decide(row.state, top);
              actions.push(
                action(
                  {
                    kind: "permanent-tutor-pay",
                    physicalId,
                    definitionId: program.definitionId,
                    operation,
                    ...(discardPhysicalId ? { discardPhysicalId } : {}),
                    remainingMana: row.state.mana,
                    life: row.state.life,
                  },
                  target,
                ),
              );
              if (actions.length > (chanceDemand ? input.budget.maximumEdges : 128))
                fail("Permanent tutor payment action budget exceeded; no partial model");
            }
          }
        }
      if (turn?.permanentTutors?.startingFrames?.components)
        for (const [physicalId, program] of turn.permanentTutors.startingFrames.components
          .programs) {
          if (!state.hand.includes(physicalId) && !state.command.includes(physicalId)) continue;
          spend();
          const result = turn.permanentTutors.startingFrames.components.executor.execute(
            state as PermanentTutorState,
            { physicalId, faceIndex: program.faceIndex },
          );
          if (result.unsupported)
            fail("Unsupported component deployment transition: " + result.reason);
          for (const next of result.transitions) {
            actions.push(
              action(
                {
                  kind: "component-deploy",
                  physicalId,
                  faceIndex: program.faceIndex,
                  programHash: program.programHash,
                  remainingMana: next.mana,
                  life: next.life,
                },
                decide(next, top),
              ),
            );
            if (actions.length > (chanceDemand ? input.budget.maximumEdges : 128))
              fail("Component deployment action budget exceeded; no partial model");
          }
        }
      if (turn) {
        const demand = currentPhaseDemand(state);
        const seen = new Set<string>();
        for (const [source, program] of turn.manaPrograms) {
          const current = state as ManaWindowState;
          const permanent = current.permanents[source];
          const permit = state.exile.includes(source) ? activePermission(state, source) : null;
          const uses =
            state.hand.includes(source) || permit
              ? [
                  {
                    kind:
                      program.sourceKind === "ritual"
                        ? ("cast-ritual" as const)
                        : ("deploy" as const),
                    physicalId: source,
                    faceIndex: program.faceIndex,
                  },
                ]
              : permanent
                ? program.modes.map((mode) => ({
                    kind: "activate" as const,
                    physicalId: source,
                    modeId: mode.modeId,
                  }))
                : [];
          for (const use of uses) {
            const behavior =
              use.kind === "activate"
                ? manaBehavior(program).modes[
                    program.modes.findIndex((mode) => mode.modeId === use.modeId)
                  ]
                : manaBehavior(program);
            const resource = permanent ? permanentResource(state, source) : null;
            const key = hash({
              sourceClass: classes.get(source),
              use: use.kind,
              behavior,
              resource,
            });
            if (seen.has(key)) continue;
            seen.add(key);
            if (permit && program.sourceKind === "land" && !permit.grant.allowsLandPlay) continue;
            const ready = permit ? (copy(current) as ManaWindowState) : current;
            if (permit) {
              ready.exile = ready.exile.filter((id) => id !== source);
              ready.hand.push(source);
            }
            const resolution = permit
              ? turn.executor.executeWithCastingPermission(ready, use, {
                  withoutManaCost: permit.grant.castingPayment === "without-mana-cost",
                  spendAsAnyColor: permit.grant.manaSpendingPermission === "any-color",
                })
              : turn.executor.execute(current, use);
            if (resolution.unsupported)
              fail("Unsupported turn resource transition: " + resolution.reason);
            for (const next of resolution.transitions) {
              if (permit) {
                const carry = next as PermissionState,
                  window = carry.permissionWindows!.find(
                    (row) => row.grant.permissionGrantId === permit.grant.permissionGrantId,
                  )!;
                window.consumedPhysicalIds.push(source);
                carry.permissionUseCounts![permit.grant.sourcePhysicalId] =
                  (carry.permissionUseCounts![permit.grant.sourcePhysicalId] ?? 0) + 1;
              }
              if (
                use.kind === "activate" &&
                !program.modes.find((mode) => mode.modeId === use.modeId)!.sacrifice &&
                next.life === state.life &&
                Object.keys(phaseDemand).every((key) => {
                  const color = key as keyof typeof phaseDemand;
                  return (
                    Math.min(next.mana[color], demand[color]) ===
                    Math.min(state.mana[color], demand[color])
                  );
                })
              )
                continue;
              const resourceAction = action(
                {
                  kind: "mana-resource",
                  sourceClass: classes.get(source)!,
                  operation: use.kind,
                  mode: { behavior, permanent: resource },
                  remainingMana: next.mana,
                  life: next.life,
                },
                decide(next, top),
              );
              if (
                ((modal &&
                  [...selection!.programs].some(
                    ([id, p]) =>
                      p.schemaVersion === "BoundSelectionAccessProgram@2" &&
                      state.hand.includes(id),
                  )) ||
                  (topSelection &&
                    [...topSelection.programs.keys()].some((id) => state.hand.includes(id)) &&
                    (program.sourceKind === "land" || use.kind === "activate"))) &&
                next.life === state.life &&
                use.kind !== "cast-ritual"
              ) {
                const harmless =
                  use.kind === "activate"
                    ? program.modes.some(
                        (mode) =>
                          mode.modeId === use.modeId &&
                          !mode.sacrifice &&
                          mode.costStrings.every((cost) => /^(?:\{0\})*$/.test(cost)),
                      )
                    : !program.creature && !program.entersTapped;
                if (harmless) {
                  const before = modalResourceFrame(state),
                    after = modalResourceFrame(next);
                  if (after[0] > before[0] || (after[0] === before[0] && after[1] > before[1]))
                    modalPreparationRanks.set(JSON.stringify([id, resourceAction.actionId]), 1);
                }
              }
              actions.push(resourceAction);
              if (actions.length > (chanceDemand ? input.budget.maximumEdges : 128))
                fail("Turn resource action budget exceeded");
            }
          }
        }
        if ((state as ManaWindowState).turn < turn.byTurn) {
          const due = Math.max(0, state.hand.length - 7),
            keys = [...new Set(state.hand.map((id) => classes.get(id)!))].sort();
          const groups = new Map(
            keys.map((key) => [key, state.hand.filter((id) => classes.get(id) === key).sort()]),
          );
          function cleanup(pattern: string[], selected: string[]) {
            spend();
            if (pattern.length === due) {
              actions.push(
                action(
                  { kind: "next-turn", discardedClasses: pattern },
                  advanceTurn(state as ManaWindowState, top, selected),
                ),
              );
              if (actions.length > (chanceDemand ? input.budget.maximumEdges : 128))
                fail("Turn cleanup action budget exceeded");
              return;
            }
            for (const key of keys) {
              if (pattern.length && key < pattern[pattern.length - 1]) continue;
              const candidate = groups.get(key)![pattern.filter((item) => item === key).length];
              if (candidate) cleanup([...pattern, key], [...selected, candidate]);
            }
          }
          cleanup([], []);
        }
      }
      if (turn?.resourceEquivalence) {
        // Same observable successor has the same future opportunities. Retain
        // one real action witness rather than inventing a canonical mana color.
        const distinct = new Map<string, (typeof actions)[number]>();
        for (const candidate of actions) {
          const prior = distinct.get(candidate.target);
          if (!prior || candidate.actionId < prior.actionId)
            distinct.set(candidate.target, candidate);
        }
        return { id, kind: "decision", actions: [...distinct.values()] };
      }
      return { id, kind: "decision", actions };
    });
  }
  function advanceTurn(state: ManaWindowState, top: number, discard: string[]) {
    spend();
    const prepared = turn!.executor.prepareNextTurn(state, discard);
    if (prepared.unsupported) fail("Unsupported turn boundary: " + prepared.reason);
    if (!prepared.transitions.length) return terminal(state, top, true);
    const next = prepared.transitions[0];
    if (turn?.permissionSources)
      (next as PermissionState).permissionWindows = (
        next as PermissionState
      ).permissionWindows!.filter((window) => window.expiresTurn >= next.turn);
    return scheduled
      ? enterScheduledPhase(next, top, "upkeep", prepared.pendingNaturalDraws)
      : draw(next, top, prepared.pendingNaturalDraws, null, -2);
  }
  const root = draw(input.state, input.knownTopCount, input.naturalDraws, null, -1);
  const programHashes = [
    ...new Set(
      [
        ...programs.values(),
        ...(turn ? [...turn.manaPrograms.values()] : []),
        ...(turn?.permissionSources ? [...turn.permissionSources.values()] : []),
      ].map((program) => hash(program)),
    ),
  ].sort();
  if (turn?.permissionSources)
    programHashes.push(hash(RESOURCE_PERMISSION_PAYMENT_SEQUENCE_POLICY));
  if (turn?.support) programHashes.push(hash(turn.support.binding));
  if (turn?.permanentTutors?.startingFrames)
    programHashes.push(
      hash(COMBO_STARTING_FRAME_POLICY),
      ...[...turn.permanentTutors.startingFrames.executors.values()].map(
        (frame) => frame.programHash,
      ),
    );
  if (turn?.permanentTutors)
    programHashes.push(
      ...[...turn.permanentTutors.programs.values()].map((program) => hash(program)),
      hash(BOUND_PERMANENT_TUTOR_POLICY),
    );
  if (turn?.permanentTutors?.startingFrames?.components)
    programHashes.push(
      ...turn.permanentTutors.startingFrames.components.executor.programHashes,
      turn.permanentTutors.startingFrames.components.executor.bindingHash,
      hash(BOUND_COMPONENT_DEPLOYMENT_POLICY),
    );
  if (additional)
    programHashes.push(
      hash(BOUND_ADDITIONAL_TUTOR_POLICY),
      hash(BOUND_TUTOR_STATE_V3_POLICY),
      ...[...additional.programs.values()].map((p) => p.programHash),
    );
  if (dynamics)
    programHashes.push(
      hash(BOUND_DYNAMIC_TUTOR_EXECUTION_POLICY),
      hash(DYNAMIC_TUTOR_PROPOSAL_POLICY),
      ...[...dynamics.programs.values()].map((p) => p.programHash),
      ...[...dynamics.entries.values()].map((p) => p.programHash),
      hash(dynamics.unsupportedEntries),
    );
  if (turn?.tutorSources)
    programHashes.push(
      ...[...new Set([...turn.tutorSources.values()].map((program) => hash(program)))],
      hash(
        turn.tutorVersion === 3
          ? BOUND_TUTOR_STATE_V3_POLICY
          : turn.tutorVersion === 2
            ? BOUND_TUTOR_STATE_V2_POLICY
            : BOUND_TUTOR_STATE_POLICY,
      ),
    );
  if (turn && !programHashes.length)
    programHashes.push(
      hash({ schemaVersion: "BoundNaturalTurnProgram@1", rules: turn.executor.rules }),
    );
  if (turn?.resourceEquivalence)
    programHashes.push(
      hash({
        ...RESOURCE_EQUIVALENCE_POLICY,
        distinguishingColors: [...distinguishingColors].sort(),
        impossibleEvents: [...impossibleEvents].sort(),
      }),
    );
  if (equipment)
    programHashes.push(
      hash(SOURCE_EQUIPMENT_PROTECTION_OBSERVED_POLICY),
      ...equipment.executor.programs.map((p) => p.programHash),
    );
  if (topSelection)
    programHashes.push(
      hash(SOURCE_TOP_SELECTION_OBSERVED_POLICY),
      hash([...topSelection.programs]),
      ...topSelection.executor.programs.map((p) => p.programHash),
    );
  if (attachment)
    programHashes.push(
      hash(BOUND_ATTACHMENT_DRAW_POLICY),
      ...[...attachment.programs.values()].map((p) => p.programHash),
    );
  if (scheduled)
    programHashes.push(
      hash(BOUND_SCHEDULED_DRAW_POLICY),
      ...[...scheduled.programs.values()].map((p) => p.programHash),
    );
  if (selection)
    programHashes.push(hash(modal ? BOUND_MODAL_SELECTION_POLICY : BOUND_SELECTION_ACCESS_POLICY));
  if (lazyRanking)
    programHashes.push(
      hash(
        selection
          ? selectionPolicy
          : additional
            ? SOURCE_ADDITIONAL_TUTOR_OBSERVED_POLICY
            : chanceDemand
              ? SOURCE_DEMANDED_DYNAMIC_TUTOR_OBSERVED_POLICY
              : SOURCE_RANKED_DYNAMIC_TUTOR_OBSERVED_POLICY,
      ),
    );
  if (selection) programHashes.splice(0, programHashes.length, ...new Set(programHashes));
  const compilerInputHash = hash({
    cardFacts: [...basic.cardFacts].sort((a, b) => a.oracleId.localeCompare(b.oracleId)),
    input,
    programHashes,
    ...(dynamics
      ? {
          dynamicTutorModel: equipment
            ? "SourceBoundTurnAccessModel@23"
            : attachment
              ? "SourceBoundTurnAccessModel@22"
              : scheduled
                ? "SourceBoundTurnAccessModel@21"
                : modal
                  ? "SourceBoundTurnAccessModel@20"
                  : selection
                    ? "SourceBoundTurnAccessModel@19"
                    : additional
                      ? "SourceBoundTurnAccessModel@18"
                      : chanceDemand
                        ? "SourceBoundTurnAccessModel@17"
                        : lazyRanking
                          ? "SourceBoundTurnAccessModel@16"
                          : "SourceBoundTurnAccessModel@15",
          ...(lazyRanking
            ? {
                policyEvaluation: selection
                  ? selectionPolicy
                  : additional
                    ? SOURCE_ADDITIONAL_TUTOR_OBSERVED_POLICY
                    : chanceDemand
                      ? SOURCE_DEMANDED_DYNAMIC_TUTOR_OBSERVED_POLICY
                      : SOURCE_RANKED_DYNAMIC_TUTOR_OBSERVED_POLICY,
              }
            : {}),
          dynamicTutorPolicy: BOUND_DYNAMIC_TUTOR_EXECUTION_POLICY,
          dynamicProposalPolicy: DYNAMIC_TUTOR_PROPOSAL_POLICY,
        }
      : {}),
    ...(deferred
      ? {
          kernelVersion: turn?.permanentTutors?.startingFrames
            ? turn.permanentTutors.startingFrames.components
              ? turn.permanentTutors.startingFrames.components.withSupport
                ? "SourceBoundTurnAccessComponentKernel@2"
                : "SourceBoundTurnAccessComponentKernel@1"
              : turn.permanentTutors.startingFrames.physicalSupport
                ? "SourceBoundTurnAccessPhysicalSupportKernel@1"
                : turn.permanentTutors.startingFrames.physicalRecovery
                  ? "SourceBoundTurnAccessPhysicalRecoveryKernel@1"
                  : turn.permanentTutors.startingFrames.startupProgress
                    ? "SourceBoundTurnAccessStartingFrameKernel@2"
                    : "SourceBoundTurnAccessStartingFrameKernel@1"
            : turn?.permanentTutors
              ? "SourceBoundTurnAccessPermanentTutorKernel@1"
              : turn?.tutorSources
                ? turn.tutorVersion === 2
                  ? "SourceBoundTurnAccessTutorKernel@2"
                  : "SourceBoundTurnAccessTutorKernel@1"
                : turn?.permissionSources
                  ? "SourceBoundTurnAccessPermissionKernel@1"
                  : "SourceBoundTurnAccessKernel@1",
          physicalManaSources: "distinct",
        }
      : {}),
    ...(turn?.support ? { support: turn.support.binding } : {}),
    ...(turn?.permanentTutors?.startingFrames?.physicalRecovery
      ? {
          physicalRecoveryPolicy: additional
            ? PHYSICAL_COMPONENT_ADDITIONAL_RECOVERY_POLICY
            : PHYSICAL_RECOVERY_POLICY,
        }
      : {}),
    ...(turn?.permanentTutors?.startingFrames?.physicalSupport
      ? {
          physicalSupportPolicy: equipment
            ? PHYSICAL_COMPONENT_EQUIPMENT_SUPPORT_POLICY
            : additional
              ? PHYSICAL_COMPONENT_ADDITIONAL_SUPPORT_POLICY
              : PHYSICAL_SUPPORT_POLICY,
          remainingFramePolicy: COMBO_REMAINING_FRAME_POLICY,
        }
      : {}),
    ...(turn?.permanentTutors?.startingFrames
      ? {
          startingFramePolicy: COMBO_STARTING_FRAME_POLICY,
          startingFrameBindings: turn.permanentTutors.startingFrames.bindings,
          ...(turn.permanentTutors.startingFrames.startupProgress
            ? {
                startupProgressPolicy: SOURCE_STARTING_FRAME_V2_OBSERVED_POLICY,
                startingFrameClassPolicy: turn.permanentTutors.startingFrames.classPolicy,
              }
            : {}),
        }
      : {}),
    ...(turn?.permanentTutors
      ? {
          permanentTutorPolicy:
            turn.permanentTutors.policyVersion === 2
              ? BOUND_PERMANENT_TUTOR_V2_POLICY
              : BOUND_PERMANENT_TUTOR_POLICY,
          permanentTutorSources: [...turn.permanentTutors.programs].map(
            ([physicalId, program]) => ({ physicalId, programHash: hash(program) }),
          ),
        }
      : {}),
    ...(turn?.tutorSources
      ? {
          tutorPolicy:
            turn.tutorVersion === 3
              ? BOUND_TUTOR_STATE_V3_POLICY
              : turn.tutorVersion === 2
                ? BOUND_TUTOR_STATE_V2_POLICY
                : BOUND_TUTOR_STATE_POLICY,
          tutorSources: [...turn.tutorSources].map(([physicalId, program]) => ({
            physicalId,
            programHash: hash(program),
          })),
        }
      : {}),
    ...(turn?.permissionSources
      ? {
          permissionSources: [...turn.permissionSources].map(([physicalId, program]) => ({
            physicalId,
            programHash: hash(program),
          })),
          permissionPolicy: RESOURCE_PERMISSION_PAYMENT_SEQUENCE_POLICY,
          transitionPolicy: SOURCE_PERMISSION_TRANSITION_POLICY,
        }
      : {}),
    ...(turn
      ? {
          turnWindow: {
            byTurn: turn.byTurn,
            drawRule: turn.drawRule,
            eventCosts: [...turn.eventCosts].sort(([a], [b]) => a.localeCompare(b)),
            manaSources: [...turn.manaPrograms].map(([physicalId, program]) => ({
              physicalId,
              programHash: hash(program),
            })),
            rules: turn.executor.rules,
            ...(turn.resourceEquivalence
              ? { resourceEquivalence: "ResourceEquivalencePolicy@1" }
              : {}),
          },
        }
      : {}),
  });
  const graph = {
    schemaVersion: "FiniteObservedDecision@2" as const,
    origin: "source-bound-compiler" as const,
    semantics: "observed-state-chance-dag" as const,
    compilerVersion: turn
      ? turn.resourceEquivalence
        ? "SourceBoundTurnAccessCompiler@2"
        : "SourceBoundTurnAccessCompiler@1"
      : "SourceBoundAccessCompiler@1",
    compilerInputHash,
    programHashes,
    root,
    routeIds: input.events.map((event) => event.eventId),
    objectiveRouteIds: input.objectiveEventIds,
    nodes: [...nodes.values()].sort((a, b) => a.id.localeCompare(b.id)),
    budget: {
      maximumStates: input.budget.maximumStates,
      maximumEdges: input.budget.maximumEdges,
      maximumArithmeticOperations: input.budget.maximumArithmeticOperations,
      maximumIntegerBits: input.budget.maximumIntegerBits,
    },
  };
  return {
    input,
    graph,
    programs,
    observations,
    actionDetails,
    compilerOperations: operations,
    getNode,
    policyAction,
    getCompilerStatistics: () => ({
      allocatedStates: memo.size + (chanceDemand ? chanceSuccessors.size : 0),
      completedStates: nodes.size,
      completedEdges: edgeCount,
      compilerOperations: operations,
      resourceClosureCache: { ...resourceClosureCache },
      ...(chanceDemand
        ? { chanceSuccessorsDeclared: chanceSuccessors.size, chanceSuccessorsRealized }
        : {}),
    }),
    resourceClosureCache: { ...resourceClosureCache },
    cardClasses: new Set(classes.values()).size,
  };
}

const turnInputSchema = inputSchema.extend({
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
const permissionTurnInputSchema = turnInputSchema.extend({
  schemaVersion: z.literal("SourceBoundTurnAccessModel@3"),
  permissionSources: z
    .array(z.strictObject({ physicalId: id, definitionId: id, locator: z.string().min(1) }))
    .max(100),
});

/** Arrival, deployment and payment are decisions within ONE observed-state
 * distribution. This is still a bounded solitaire model, not combo execution,
 * opponent survival, recovery or a full deck win probability. */
export function compileSourceBoundTurnAccess(
  basic: Basic,
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
) {
  const parsed = turnInputSchema.parse(raw);
  return compileTurnAccess(basic, parsed, rules, false);
}
export function compileSourceBoundTurnAccessV2(
  basic: Basic,
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
) {
  const parsed = turnInputSchema
    .extend({ schemaVersion: z.literal("SourceBoundTurnAccessModel@2") })
    .parse(raw);
  return compileTurnAccess(basic, parsed, rules, true);
}
function compileTurnAccess(
  basic: Basic,
  parsed: Omit<z.infer<typeof turnInputSchema>, "schemaVersion">,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
  resourceEquivalence: boolean,
) {
  const prepared = prepareTurnAccess(basic, parsed, rules, resourceEquivalence);
  return compileAccess(basic, prepared.input, prepared.turn);
}
function prepareTurnAccess(
  basic: Basic,
  parsed: Omit<z.infer<typeof turnInputSchema>, "schemaVersion">,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
  resourceEquivalence: boolean,
  permanentTutorSources?: Array<{ oracleId: string; definitionId: string }>,
  componentSources?: Array<{ oracleId: string; faceIndex: number }>,
) {
  if (
    Object.values(parsed.state.mana).some((amount) => amount !== 0) ||
    parsed.state.phase !== "main" ||
    parsed.state.battlefield.length ||
    parsed.state.hand.length + parsed.naturalDraws > 7
  )
    fail("Invalid initial turn resources or opening hand");
  unique(
    parsed.manaSources.map((source) => source.physicalId),
    "mana source identities",
  );
  const executor = createBoundManaExecutor({
      basic,
      ...rules,
      ...(permanentTutorSources ? { permanentTutorSources } : {}),
      ...(componentSources ? { componentSources } : {}),
    }),
    manaPrograms = new Map<string, ManaProgram>();
  for (const source of [...parsed.manaSources].sort((a, b) =>
    a.physicalId.localeCompare(b.physicalId),
  )) {
    const physical = parsed.state.cards.find((card) => card.physicalId === source.physicalId);
    if (!physical) fail("Unknown physical mana source");
    const compiled = executor.compile({ oracleId: physical.oracleId, faceIndex: source.faceIndex });
    if (!compiled.supported) fail("Unsupported mana source program: " + compiled.reason);
    manaPrograms.set(source.physicalId, compiled.program);
  }
  const eventCosts = new Map(parsed.events.map((event) => [event.eventId, event.manaCosts]));
  for (const costs of eventCosts.values())
    if (!validateWindowCostExpressions(costs).supported) fail("Unsupported event payment cost");
  const { manaSources: _sources, turnWindow, ...base } = parsed;
  const input: Input = {
    ...base,
    schemaVersion: "SourceBoundAccessModel@1",
    events: base.events.map(({ manaCosts: _costs, ...event }) => event),
  };
  Object.assign(input.state, {
    turn: 0,
    landsPlayedThisTurn: 0,
    permanents: {},
    drawRule: turnWindow.drawRule,
  });
  return {
    input,
    turn: {
      executor,
      byTurn: turnWindow.byTurn,
      drawRule: turnWindow.drawRule,
      manaPrograms,
      eventCosts,
      ...(resourceEquivalence ? { resourceEquivalence: true as const } : {}),
    },
  };
}

function prepareKernelFactory(
  basic: Basic,
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
  onCompilerSpend?: () => void,
) {
  const parsed = turnInputSchema
    .extend({ schemaVersion: z.literal("SourceBoundTurnAccessModel@2") })
    .parse(raw);
  const names = new Set<string>();
  for (const source of parsed.manaSources) {
    const physical = parsed.state.cards.find((card) => card.physicalId === source.physicalId);
    const face = basic.cardFacts
      .find((card) => card.oracleId === physical?.oracleId)
      ?.faces.find((face) => face.faceIndex === source.faceIndex);
    if (face?.supertypes.includes("Legendary")) {
      if (names.has(face.name))
        fail("Duplicate legendary sources require a legend-rule transition outside this kernel");
      names.add(face.name);
    }
  }
  const prepared = prepareTurnAccess(basic, parsed, rules, true),
    policyHash = hash(SOURCE_OBSERVED_POLICY);
  return () => {
    const compiled = compileAccess(
      basic,
      structuredClone(prepared.input),
      { ...prepared.turn, onCompilerSpend },
      true,
    );
    return {
      modelHash: compiled.graph.compilerInputHash,
      policyHash,
      root: compiled.graph.root,
      routeIds: compiled.graph.routeIds,
      objectiveRouteIds: compiled.graph.objectiveRouteIds,
      programHashes: compiled.graph.programHashes,
      getNode: (id: string): PolicyModelNode => compiled.getNode(id),
      selectAction: compiled.policyAction,
      statistics: compiled.getCompilerStatistics,
    };
  };
}
export const createSourceBoundTurnAccessKernelFactory = prepareKernelFactory;
export function createSourceBoundTurnAccessPermissionKernelFactory(
  basic: Basic,
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
  onCompilerSpend?: () => void,
) {
  return createPermissionKernelFactory(basic, raw, rules, onCompilerSpend);
}
function createPermissionKernelFactory(
  basic: Basic,
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
  onCompilerSpend?: () => void,
  support?: BoundTurnSupport,
  tutorSources?: Map<string, TutorProgram>,
  tutorVersion?: 2 | 3,
  tutorExecutor?: ReturnType<typeof createBoundTutorExecutorV2>,
  permanentTutors?: PermanentTutorContext,
) {
  basic = structuredClone(basic);
  rules = { ...rules, reference: structuredClone(rules.reference) };
  if (rules.sourcePolicy !== "BoundManaSourcePolicy@3")
    fail("Permission turn model requires explicit BoundManaSourcePolicy@3");
  const { permissionSources: selected, ...parsed } = permissionTurnInputSchema.parse(raw);
  unique(
    selected.map((source) => source.physicalId),
    "permission source physical identities",
  );
  const prepared = prepareTurnAccess(
      basic,
      parsed,
      rules,
      false,
      permanentTutors?.refs,
      permanentTutors?.startingFrames?.components?.refs,
    ),
    permissionSources = new Map<string, PermissionProgram>();
  const legendaryNames = new Set<string>();
  for (const source of parsed.manaSources) {
    const physical = parsed.state.cards.find((card) => card.physicalId === source.physicalId)!;
    const face = basic.cardFacts
      .find((card) => card.oracleId === physical.oracleId)!
      .faces.find((face) => face.faceIndex === source.faceIndex)!;
    if (face.supertypes.includes("Legendary")) {
      if (legendaryNames.has(face.name))
        fail("Duplicate legendary sources require a legend-rule transition outside this kernel");
      legendaryNames.add(face.name);
    }
  }
  for (const source of selected) {
    const object = parsed.state.cards.find((card) => card.physicalId === source.physicalId);
    if (!object) fail("Unknown permission turn source identity");
    const compiled = compileResourceAccessGrantProgram(basic, {
      oracleId: object.oracleId,
      definitionId: source.definitionId,
      locator: source.locator,
    });
    if (!compiled.supported) fail("Unsupported permission turn source program: " + compiled.reason);
    if (
      compiled.program.sourceOwner !== "you" ||
      compiled.program.permissionDeadline === "during-resolution"
    )
      fail("Permission source requires an unsupported owner or timing model");
    permissionSources.set(source.physicalId, compiled.program);
  }
  Object.assign(prepared.input.state, {
    ...(permanentTutors?.startingFrames?.components?.dynamic?.equipmentProtection
      ? { protectionAttachments: {}, protectionPreparationHistory: [] }
      : {}),
    permissionWindows: [],
    permissionUseCounts: {},
    ...(permanentTutors?.startingFrames?.components?.dynamic
      ? { tutorContinuousEffects: [], dynamicEntryReceipts: {} }
      : {}),
    ...(permanentTutors
      ? {
          commanderCasts: Object.fromEntries(
            parsed.state.cards
              .filter(
                (card) =>
                  basic.cardFacts.find((fact) => fact.oracleId === card.oracleId)!.zone ===
                  "command",
              )
              .map((card) => [card.physicalId, 0]),
          ),
        }
      : {}),
  });
  return () => {
    const compiled = compileAccess(
      basic,
      structuredClone(prepared.input),
      {
        ...prepared.turn,
        permissionSources,
        rules,
        onCompilerSpend,
        ...(support ? { support } : {}),
        ...(tutorSources
          ? {
              tutorSources,
              ...(tutorVersion ? { tutorVersion } : {}),
              ...(tutorExecutor ? { tutorExecutor } : {}),
              ...(permanentTutors ? { permanentTutors } : {}),
            }
          : {}),
      },
      true,
    );
    return {
      modelHash: compiled.graph.compilerInputHash,
      policyHash: hash(
        permanentTutors?.startingFrames?.components?.dynamic?.topSelection
          ? SOURCE_TOP_SELECTION_OBSERVED_POLICY
          : permanentTutors?.startingFrames?.components?.dynamic?.equipmentProtection
            ? SOURCE_EQUIPMENT_PROTECTION_OBSERVED_POLICY
            : permanentTutors?.startingFrames?.components?.dynamic?.attachmentDraw
              ? SOURCE_ATTACHMENT_DRAW_OBSERVED_POLICY
              : permanentTutors?.startingFrames?.components?.dynamic?.scheduledDraw
                ? SOURCE_SCHEDULED_DRAW_OBSERVED_POLICY
                : permanentTutors?.startingFrames?.components?.dynamic?.selectionAccess?.modal
                  ? SOURCE_MODAL_SELECTION_OBSERVED_POLICY
                  : permanentTutors?.startingFrames?.components?.dynamic?.selectionAccess
                    ? SOURCE_SELECTION_OBSERVED_POLICY
                    : permanentTutors?.startingFrames?.components?.dynamic?.additionalTutors
                      ? SOURCE_ADDITIONAL_TUTOR_OBSERVED_POLICY
                      : permanentTutors?.startingFrames?.components?.dynamic?.policyEvaluation ===
                          "sampled-chance-demand@1"
                        ? SOURCE_DEMANDED_DYNAMIC_TUTOR_OBSERVED_POLICY
                        : permanentTutors?.startingFrames?.components?.dynamic?.policyEvaluation
                          ? SOURCE_RANKED_DYNAMIC_TUTOR_OBSERVED_POLICY
                          : permanentTutors?.startingFrames?.components?.dynamic
                            ? SOURCE_DYNAMIC_TUTOR_OBSERVED_POLICY
                            : permanentTutors?.policyVersion === 2
                              ? SOURCE_COMPONENT_TUTOR_V2_OBSERVED_POLICY
                              : permanentTutors?.startingFrames
                                ? permanentTutors.startingFrames.components
                                  ? permanentTutors.startingFrames.components.withSupport
                                    ? SOURCE_COMPONENT_SUPPORT_OBSERVED_POLICY
                                    : SOURCE_COMPONENT_OBSERVED_POLICY
                                  : permanentTutors.startingFrames.physicalSupport
                                    ? SOURCE_PHYSICAL_SUPPORT_OBSERVED_POLICY
                                    : permanentTutors.startingFrames.physicalRecovery
                                      ? SOURCE_PHYSICAL_RECOVERY_OBSERVED_POLICY
                                      : permanentTutors.startingFrames.startupProgress
                                        ? SOURCE_STARTING_FRAME_V2_OBSERVED_POLICY
                                        : SOURCE_STARTING_FRAME_OBSERVED_POLICY
                                : permanentTutors
                                  ? SOURCE_PERMANENT_TUTOR_OBSERVED_POLICY
                                  : tutorSources
                                    ? support
                                      ? SOURCE_TUTOR_SUPPORT_OBSERVED_POLICY
                                      : SOURCE_TUTOR_OBSERVED_POLICY
                                    : support
                                      ? SOURCE_SUPPORT_OBSERVED_POLICY
                                      : SOURCE_PERMISSION_OBSERVED_POLICY,
      ),
      root: compiled.graph.root,
      routeIds: compiled.graph.routeIds,
      objectiveRouteIds: compiled.graph.objectiveRouteIds,
      programHashes: compiled.graph.programHashes,
      getNode: (id: string): PolicyModelNode => compiled.getNode(id),
      selectAction: compiled.policyAction,
      statistics: compiled.getCompilerStatistics,
      inspectDecision: (id: string) => {
        const node = compiled.getNode(id);
        return structuredClone({
          schemaVersion: tutorSources
            ? "SourceTurnDecisionWitness@2"
            : "SourceTurnDecisionWitness@1",
          visibility: "internal",
          nodeId: id,
          observation: compiled.observations.get(id) ?? null,
          actions:
            node.kind === "decision"
              ? node.actions.map((action) => ({
                  actionId: action.actionId,
                  detail: compiled.actionDetails.get(action.actionId),
                }))
              : [],
        });
      },
    };
  };
}
export function createSourceBoundTurnAccessKernel(
  basic: Basic,
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
) {
  return prepareKernelFactory(basic, raw, rules)();
}
const originalSourceSamplingSchema = z.strictObject({
  schemaVersion: z.literal("SourceBoundTurnSampling@1"),
  seed: id,
  sampleCount: count.positive(),
  confidenceLevel: z.number().finite().gt(0).lt(1),
  budget: z.strictObject({
    maximumTransitions: count.positive(),
    maximumTotalCompilerOperations: count.positive(),
  }),
});
const sourceSamplingSchema = z.discriminatedUnion("schemaVersion", [
  originalSourceSamplingSchema,
  originalSourceSamplingSchema.extend({
    schemaVersion: z.literal("SourceBoundTurnSampling@2"),
    intervalMethod: z.enum([
      "simultaneous-Hoeffding-Bernoulli@1",
      "simultaneous-Chernoff-KL-Bernoulli@1",
    ]),
  }),
]);
export function analyzeSourceBoundTurnAccessSampled(
  basic: Basic,
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
  sampling: unknown,
) {
  const request = sourceSamplingSchema.parse(sampling);
  let operations = 0;
  const create = prepareKernelFactory(basic, raw, rules, () => {
    if (++operations > request.budget.maximumTotalCompilerOperations)
      fail("Sampling aggregate compiler operation budget exceeded; no partial estimate");
  });
  const initial = create();
  let current = initial,
    kernels = 0;
  const statistics = {
    kernels: 0,
    peakAllocatedStates: 0,
    peakExpandedStates: 0,
    totalCompilerOperations: 0,
  };
  const finish = () => {
    const stats = current.statistics();
    statistics.kernels++;
    statistics.peakAllocatedStates = Math.max(
      statistics.peakAllocatedStates,
      stats.allocatedStates,
    );
    statistics.peakExpandedStates = Math.max(statistics.peakExpandedStates, stats.completedStates);
    statistics.totalCompilerOperations += stats.compilerOperations;
  };
  const estimate = evaluateSeededPolicy(
    {
      schemaVersion:
        request.schemaVersion === "SourceBoundTurnSampling@1"
          ? "SeededPolicyEvaluationInput@1"
          : "SeededPolicyEvaluationInput@2",
      ...(request.schemaVersion === "SourceBoundTurnSampling@2"
        ? { intervalMethod: request.intervalMethod }
        : {}),
      modelHash: initial.modelHash,
      policyHash: initial.policyHash,
      seed: request.seed,
      sampleCount: request.sampleCount,
      confidenceLevel: request.confidenceLevel,
      routeIds: initial.routeIds,
      objectiveRouteIds: initial.objectiveRouteIds,
      budget: { maximumTransitions: request.budget.maximumTransitions },
    },
    () => {
      if (kernels++) {
        finish();
        current = create();
      }
      return current;
    },
  );
  finish();
  return {
    schemaVersion: "SourceBoundTurnPolicyEstimate@1" as const,
    visibility: "internal" as const,
    eventScope: "starting-frame-access-and-payment-by-turn" as const,
    requestHash: hash({ modelHash: initial.modelHash, request }),
    estimate,
    programHashes: initial.programHashes,
    compilerStatistics: statistics,
    limitations: [
      "One observed-progress policy is evaluated; its gap from an optimal policy is not quantified.",
      "Physical mana sources, legal payments, regions, draw order and one land play per turn share the same supported transition kernel.",
      "Unlisted actions, duplicate legendary source names, full route execution, opposing responses, protection and recovery remain outside this model.",
    ],
  };
}
export function analyzeSourceBoundTurnAccessV2(
  basic: Basic,
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
) {
  const compiled = compileSourceBoundTurnAccessV2(basic, raw, rules),
    solution = solveSourceBoundDecision(compiled.graph);
  return {
    ...solution,
    schemaVersion: "SourceBoundTurnAccessResult@2" as const,
    scope: "source-bound-access-and-payment-by-turn" as const,
    statistics: {
      ...solution.statistics,
      compilerOperations: compiled.compilerOperations,
      cardClasses: compiled.cardClasses,
    },
    limitations: [
      ...solution.limitations,
      "Unused mana colors are equivalent only for the declared cost and action grammar; real action witnesses are retained.",
      "An absent production color proves failure only within the declared supported-action model; unsupported actions are not inferred.",
      "No opponent model, full combo execution, protection, recovery or unconditional deck win probability is supplied.",
    ],
  };
}
export function analyzeSourceBoundTurnAccess(
  basic: Basic,
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
) {
  const compiled = compileSourceBoundTurnAccess(basic, raw, rules),
    solution = solveSourceBoundDecision(compiled.graph);
  return {
    ...solution,
    schemaVersion: "SourceBoundTurnAccessResult@1" as const,
    scope: "source-bound-access-and-payment-by-turn" as const,
    statistics: {
      ...solution.statistics,
      compilerOperations: compiled.compilerOperations,
      cardClasses: compiled.cardClasses,
    },
    limitations: [
      ...solution.limitations,
      "One common shuffled library, declared opening hand and supported source programs; no mulligan policy.",
      "Normal land plays, deployment, tapping, summoning sickness, sacrifices, rituals, cleanup and natural draws share one resource state.",
      "Declared source and face modes only; unlisted uses, additional continuous effects, opponent actions, combo execution and recovery are outside this model.",
      "Payable mana costs and required zone slots do not by themselves prove the route's full rules chain or win the game.",
    ],
  };
}

export function analyzeSourceBoundAccess(basic: Basic, raw: unknown) {
  const compiled = compileSourceBoundAccess(basic, raw),
    solution = solveSourceBoundDecision(compiled.graph);
  return {
    ...solution,
    schemaVersion: "SourceBoundAccessResult@1" as const,
    scope: "conditional-access-under-declared-resources" as const,
    statistics: {
      ...solution.statistics,
      compilerOperations: compiled.compilerOperations,
      cardClasses: compiled.cardClasses,
    },
    limitations: [
      ...solution.limitations,
      "The unknown library tail is uniformly shuffled; only the declared prefix order is known.",
      "Declared sources use bound printed hand-cast programs and one shared resource state. Only their supported clauses execute.",
      "The supplied mana/life state is a condition, not a probability of producing those resources by any turn.",
      "No opposing responses, extra triggers, replacement effects, land-play policy, combo execution or unconditional deck win probability is inferred.",
    ],
  };
}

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
type BoundTurnSupport = {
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
export function createSourceBoundTurnAccessSupportKernelFactory(
  basic: Basic,
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
  onCompilerSpend?: () => void,
) {
  return prepareSupportKernelFactory(basic, raw, rules, onCompilerSpend);
}
function prepareSupportKernelFactory(
  basic: Basic,
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
  onCompilerSpend?: () => void,
  tutorSources?: Map<string, TutorProgram>,
  tutorVersion?: 2 | 3,
  tutorExecutor?: ReturnType<typeof createBoundTutorExecutorV2>,
  permanentTutors?: PermanentTutorContext,
) {
  basic = structuredClone(basic);
  const { supportScenarios, ...selected } = sourceBoundSupportInputSchema.parse(raw);
  unique(
    supportScenarios.map((row) => row.eventId),
    "support event identities",
  );
  const byPhysical = new Map(selected.state.cards.map((card) => [card.physicalId, card.oracleId]));
  const physicalRecoveryBindings: Array<{ eventId: string; bindingHash: string }> = [];
  const physicalSupportBindings: Array<{ eventId: string; bindingHash: string }> = [];
  const physicalSupportPaymentClasses = permanentTutors?.startingFrames?.physicalSupport
    ? new Map(selected.state.cards.map((card) => [card.physicalId, [] as string[]]))
    : undefined;
  const support: BoundTurnSupport = {
    binding: {
      policy: SOURCE_SUPPORT_OBSERVED_POLICY,
      transitions: SHARED_SUPPORT_TRANSITION_POLICY,
      supportScenarios,
      profiles: basic.intrinsicCapabilities.cards,
      ...(permanentTutors?.startingFrames?.physicalRecovery
        ? {
            physicalRecoveryPolicy: permanentTutors.startingFrames.components?.dynamic
              ?.additionalTutors
              ? PHYSICAL_COMPONENT_ADDITIONAL_RECOVERY_POLICY
              : permanentTutors.startingFrames.components?.withSupport
                ? PHYSICAL_COMPONENT_RECOVERY_POLICY
                : PHYSICAL_RECOVERY_POLICY,
            physicalRecoveryBindings,
          }
        : {}),
      ...(permanentTutors?.startingFrames?.physicalSupport
        ? {
            physicalSupportPolicy: permanentTutors.startingFrames.components?.dynamic
              ?.equipmentProtection
              ? PHYSICAL_COMPONENT_EQUIPMENT_SUPPORT_POLICY
              : permanentTutors.startingFrames.components?.dynamic?.additionalTutors
                ? PHYSICAL_COMPONENT_ADDITIONAL_SUPPORT_POLICY
                : permanentTutors.startingFrames.components?.withSupport
                  ? PHYSICAL_COMPONENT_SUPPORT_POLICY
                  : PHYSICAL_SUPPORT_POLICY,
            physicalSupportBindings,
          }
        : {}),
    },
    ...(physicalSupportPaymentClasses ? { paymentClasses: physicalSupportPaymentClasses } : {}),
    costs: [],
    distinguished: new Set(),
    checks: new Map(),
    progress: new Map(),
  };
  const asPlanState = (state: AccessWindowState): PlanWindowState => {
    const zones = Object.fromEntries(
      ["hand", "battlefield", "graveyard", "exile", "command"].map((zone) => {
        const counts: Record<string, number> = {};
        for (const physicalId of state[zone as "hand"]) {
          const oracleId = byPhysical.get(physicalId)!;
          counts[oracleId] = (counts[oracleId] ?? 0) + 1;
        }
        return [zone, counts];
      }),
    );
    const tapped: Record<string, number> = {},
      readyToTap: Record<string, number> = {},
      current = state as ManaWindowState;
    for (const physicalId of state.battlefield) {
      const oracleId = byPhysical.get(physicalId)!,
        permanent = current.permanents[physicalId];
      if (!permanent) fail("Support battlefield object lacks physical readiness state");
      if (permanent.tapped) tapped[oracleId] = (tapped[oracleId] ?? 0) + 1;
      else if (
        permanent.controllerSinceTurn < current.turn ||
        basic.cardFacts.find((card) => card.oracleId === oracleId)!.keywords.includes("Haste") ||
        Boolean(
          rules.dynamicTutorPolicy &&
          getDynamicTutorCharacteristics(basic, current as DynamicTutorState, physicalId).haste,
        )
      )
        readyToTap[oracleId] = (readyToTap[oracleId] ?? 0) + 1;
    }
    return {
      hand: {},
      battlefield: {},
      graveyard: {},
      command: {},
      ...zones,
      tapped,
      readyToTap,
      mana: { ...state.mana },
      life: state.life,
    };
  };
  for (const declaration of supportScenarios) {
    const equipment = permanentTutors?.startingFrames?.components?.dynamic?.equipmentProtection,
      p = equipment?.programs.get(declaration.sourcePhysicalId);
    if (p) {
      const event = selected.events.find((e) => e.eventId === declaration.eventId);
      if (
        !event ||
        p.source.definitionId !== declaration.definitionId ||
        declaration.alternativeDefinitionId ||
        declaration.scenario.kind !== "protect"
      )
        fail("Equipment support requires its exact static protection and target");
      const target = declaration.scenario.targetPhysicalId;
      if (
        !event.slots.some(
          (slot) => slot.zone === "battlefield" && slot.physicalIds.includes(target),
        )
      )
        fail("Equipment support target must bind a battlefield component");
      support.distinguished.add(target);
      support.distinguished.add(declaration.sourcePhysicalId);
      support.costs.push(p.deploymentCost, ...p.equipCosts);
      support.progress.set(
        declaration.eventId,
        (state) =>
          Number(state.battlefield.includes(declaration.sourcePhysicalId)) +
          Number(
            (state as EquipmentProtectionState).protectionAttachments?.[
              declaration.sourcePhysicalId
            ] === target,
          ),
      );
      support.checks.set(declaration.eventId, (state, startup) => {
        if (
          !state.battlefield.includes(declaration.sourcePhysicalId) ||
          (state as EquipmentProtectionState).protectionAttachments?.[
            declaration.sourcePhysicalId
          ] !== target
        )
          return false;
        const frame = permanentTutors!.startingFrames!.executors.get(declaration.eventId);
        if (frame) {
          const r = frame.execute(state as ManaWindowState);
          if (r.status === "unsupported")
            fail("Unsupported equipment starting frame: " + r.reasonCodes.join(","));
          if (r.status !== "ready") return false;
        }
        return (
          equipment!.executor.checkStartupProtection(state as EquipmentProtectionState, {
            slots: event.slots,
            manaCosts: startup,
            threat: {
              targetPhysicalId: target,
              threatIsTargeted:
                declaration.scenario.kind === "protect" && declaration.scenario.threatIsTargeted,
              threatController: "opponent",
            },
          }).status === "ready"
        );
      });
      continue;
    }
    const demandStart = support.costs.length;
    const event = selected.events.find((event) => event.eventId === declaration.eventId);
    if (!event) fail("Unknown support event identity");
    const oracleId = byPhysical.get(declaration.sourcePhysicalId),
      fact = basic.cardFacts.find((card) => card.oracleId === oracleId),
      profile = basic.intrinsicCapabilities.cards.find((card) => card.oracleId === oracleId),
      binding = profile?.abilities.find(
        (binding) => binding.definitionId === declaration.definitionId,
      );
    if (!fact || !profile || !binding) fail("Unbound support source ability");
    if (event.slots.some((slot) => slot.physicalIds.includes(declaration.sourcePhysicalId)))
      fail(
        "Support source overlaps a required physical component; an explicit execution model is required",
      );
    const ability = profile.profile.abilities[Number(binding.pointer.split("/")[2])],
      face = fact.faces.find((face) => face.faceIndex === ability.origin.faceIndex)!;
    const expectedOperation =
      declaration.scenario.kind === "counter"
        ? "counter"
        : declaration.scenario.kind === "protect"
          ? "grant-keyword"
          : "move-zone";
    if (
      !("instructions" in ability) ||
      !ability.instructions.some(
        (instruction) => "operation" in instruction && instruction.operation === expectedOperation,
      )
    )
      fail("Declared support operation is absent from its bound source ability");
    if (declaration.scenario.kind === "counter" || declaration.scenario.kind === "recover") {
      const zone = declaration.scenario.kind === "counter" ? "stack" : "graveyard";
      if (
        !("queries" in ability) ||
        !ability.instructions.some(
          (instruction) =>
            "operation" in instruction &&
            instruction.operation === expectedOperation &&
            "queryKeys" in instruction &&
            ability.queries.some(
              (query) =>
                instruction.queryKeys.includes(query.queryKey) &&
                query.kind === "objects" &&
                query.location.kind === "zone" &&
                query.location.zone === zone,
            ),
        )
      )
        fail("Declared support operation lacks its required source region");
    }
    const ref = {
      oracleId: fact.oracleId,
      definitionId: declaration.definitionId,
      ...(declaration.alternativeDefinitionId
        ? { alternativeDefinitionId: declaration.alternativeDefinitionId }
        : {}),
    };
    let scenario: Parameters<typeof executeBoundSupportUse>[3];
    if (declaration.scenario.kind === "counter") {
      const threatOracleId = declaration.scenario.threatOracleId;
      const threat = basic.cardFacts.find((card) => card.oracleId === threatOracleId);
      if (!threat) fail("Unknown declared counter threat Oracle");
      scenario = { kind: "counter", threat };
    } else {
      const targetId = declaration.scenario.targetPhysicalId,
        targetOracleId = byPhysical.get(targetId);
      if (
        !targetOracleId ||
        !event.slots.some(
          (slot) => slot.zone === "battlefield" && slot.physicalIds.includes(targetId),
        )
      )
        fail("Support target must be an explicit battlefield component of this event");
      if (targetOracleId === fact.oracleId)
        fail(
          "Support source and target share an Oracle; this conditional model requires distinct source and target identities",
        );
      support.distinguished.add(targetId);
      if (declaration.scenario.kind === "recover" && declaration.scenario.recastToBattlefield) {
        const target = basic.cardFacts.find((card) => card.oracleId === targetOracleId)!;
        if (target.faces.length !== 1 || !target.faces[0].manaCost)
          fail("Recovery recast demand requires a bound single-face cost");
        support.costs.push(target.faces[0].manaCost);
      }
      scenario =
        declaration.scenario.kind === "protect"
          ? {
              kind: "protect",
              targetOracleId,
              threatRemoval: declaration.scenario.threatRemoval,
              threatIsTargeted: declaration.scenario.threatIsTargeted,
            }
          : {
              kind: "recover",
              targetOracleId,
              recastToBattlefield: declaration.scenario.recastToBattlefield,
            };
    }
    // Identity/evidence validation is eager even if this card is never drawn.
    const eagerCheck = (
      permanentTutors?.startingFrames?.physicalRecovery && scenario.kind === "recover"
        ? executeBoundSupportUseV3
        : executeBoundSupportUse
    )(
      basic,
      asPlanState({ ...selected.state, battlefield: [] } as AccessWindowState),
      ref,
      scenario,
    );
    if (
      eagerCheck.unsupported &&
      !(
        equipment &&
        scenario.kind === "protect" &&
        compileBoundTargetedCounterProtection(basic, ref)
      )
    )
      fail("Unsupported shared support source grammar: " + eagerCheck.reason);
    if (ability.kind === "activated" && "costs" in ability) {
      for (const cost of ability.costs)
        if (cost.kind === "mana")
          support.costs.push(
            "{" +
              cost.generic +
              "}" +
              Object.entries(cost.pips)
                .map(([color, count]) => ("{" + color + "}").repeat(count))
                .join(""),
          );
    } else if (
      permanentTutors?.startingFrames?.physicalSupport &&
      declaration.alternativeDefinitionId
    )
      support.costs.push("{0}");
    else if (face.manaCost) support.costs.push(face.manaCost);
    else fail("Support source has no bound mana demand");
    if (declaration.scenario.kind === "recover") support.costs.push(...event.manaCosts);
    support.distinguished.add(declaration.sourcePhysicalId);
    const progress = compileWindowPaymentProgress([
      ...event.manaCosts,
      ...support.costs.slice(demandStart),
    ]);
    support.progress.set(event.eventId, (state) =>
      state.hand.includes(declaration.sourcePhysicalId) ||
      state.battlefield.includes(declaration.sourcePhysicalId)
        ? progress(state)
        : 0,
    );
    support.checks.set(event.eventId, (state, startupCosts) => {
      if (
        !state.hand.includes(declaration.sourcePhysicalId) &&
        !state.battlefield.includes(declaration.sourcePhysicalId)
      )
        return false;
      const before = asPlanState(state);
      if (declaration.scenario.kind !== "counter") {
        if (!state.battlefield.includes(declaration.scenario.targetPhysicalId)) return false;
        if (declaration.scenario.kind === "recover") {
          const target = byPhysical.get(declaration.scenario.targetPhysicalId)!;
          before.battlefield[target]--;
          before[declaration.scenario.threatRemoval === "destroy" ? "graveyard" : "exile"]![
            target
          ] =
            (before[declaration.scenario.threatRemoval === "destroy" ? "graveyard" : "exile"]![
              target
            ] ?? 0) + 1;
          // Preserve readiness of other physical copies of the same Oracle.
          const removed = (state as ManaWindowState).permanents[
            declaration.scenario.targetPhysicalId
          ];
          if (removed.tapped) before.tapped[target]--;
          else if ((before.readyToTap?.[target] ?? 0) > 0) before.readyToTap![target]--;
        }
      }
      for (const paid of payWindowCosts(before, startupCosts)) {
        const result = executeBoundSupportUse(basic, paid, ref, scenario);
        if (result.unsupported) fail("Unsupported shared support operation: " + result.reason);
        for (const transition of result.transitions) {
          if (declaration.scenario.kind !== "recover") return true;
          const target = byPhysical.get(declaration.scenario.targetPhysicalId)!;
          if (
            (transition.state.battlefield[target] ?? 0) <
            (asPlanState(state).battlefield[target] ?? 0)
          )
            continue;
          if (payWindowCosts(transition.state, startupCosts).length) return true;
        }
      }
      return false;
    });
    if (
      permanentTutors?.startingFrames?.physicalRecovery &&
      declaration.scenario.kind === "recover"
    ) {
      const physical = (
        permanentTutors.startingFrames.components?.withSupport
          ? createBoundComponentPhysicalRecoveryExecutor
          : createBoundPhysicalRecoveryExecutor
      )(basic, {
        ...rules,
        ...(permanentTutors?.startingFrames?.components?.dynamic?.additionalTutors
          ? {
              additionalTutorPolicy:
                BOUND_ADDITIONAL_TUTOR_POLICY.version as "BoundAdditionalTutorPolicy@1",
            }
          : {}),
        declaration,
        population: selected.state.cards,
      });
      physicalRecoveryBindings.push({
        eventId: declaration.eventId,
        bindingHash: physical.bindingHash,
      });
      support.checks.set(declaration.eventId, (state, startupCosts) => {
        const receipt = physical.execute(
          state as ManaWindowState,
          startupCosts,
          permanentTutors.startingFrames!.executors.get(declaration.eventId),
        );
        if (receipt.status === "unsupported")
          fail("Unsupported physical recovery window: " + receipt.reasonCodes.join(","));
        return receipt.status === "ready";
      });
    }
    if (
      permanentTutors?.startingFrames?.physicalSupport &&
      declaration.scenario.kind !== "recover"
    ) {
      const physical = (
        permanentTutors.startingFrames.components?.withSupport
          ? createBoundComponentPhysicalSupportExecutor
          : createBoundPhysicalSupportExecutor
      )(basic, {
        ...rules,
        ...(permanentTutors?.startingFrames?.components?.dynamic?.additionalTutors
          ? {
              additionalTutorPolicy:
                BOUND_ADDITIONAL_TUTOR_POLICY.version as "BoundAdditionalTutorPolicy@1",
            }
          : {}),
        declaration,
        event,
        population: selected.state.cards,
      });
      physicalSupportBindings.push({
        eventId: declaration.eventId,
        bindingHash: physical.bindingHash,
      });
      for (const card of selected.state.cards)
        physicalSupportPaymentClasses!
          .get(card.physicalId)!
          .push(physical.paymentClassFor(card.physicalId));
      support.checks.set(declaration.eventId, (state) => {
        const receipt = physical.execute(
          state as ManaWindowState,
          permanentTutors.startingFrames!.executors.get(declaration.eventId),
        );
        if (receipt.status === "unsupported")
          fail("Unsupported physical response window: " + receipt.reasonCodes.join(","));
        return receipt.status === "ready";
      });
    }
  }
  return createPermissionKernelFactory(
    basic,
    { ...selected, schemaVersion: "SourceBoundTurnAccessModel@3" },
    rules,
    onCompilerSpend,
    support,
    tutorSources,
    tutorVersion,
    tutorExecutor,
    permanentTutors,
  );
}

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
export function createSourceBoundTurnAccessTutorKernelFactory(
  basic: Basic,
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
  onCompilerSpend?: () => void,
) {
  return createTutorKernelFactory(basic, raw, rules, onCompilerSpend, false);
}
export function createSourceBoundTurnAccessTutorV2KernelFactory(
  basic: Basic,
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
  onCompilerSpend?: () => void,
) {
  return createTutorKernelFactory(basic, raw, rules, onCompilerSpend, true);
}
function createTutorKernelFactory(
  basic: Basic,
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
  onCompilerSpend: (() => void) | undefined,
  extended: boolean,
  permanentTutors?: PermanentTutorContext,
) {
  basic = structuredClone(basic);
  const {
    tutorSources: selected,
    supportScenarios,
    ...parsed
  } = (extended ? sourceBoundTutorV2TurnInputSchema : sourceBoundTutorTurnInputSchema).parse(raw);
  unique(
    selected.map((source) => source.physicalId),
    "tutor source physical identities",
  );
  const sourceQualifier = Boolean(
    permanentTutors?.startingFrames?.components?.dynamic?.additionalTutors,
  );
  const tutorSources = new Map<string, TutorProgram>();
  for (const source of [...selected].sort((a, b) => a.physicalId.localeCompare(b.physicalId))) {
    const physical = parsed.state.cards.find((card) => card.physicalId === source.physicalId);
    if (!physical) fail("Unknown tutor source physical identity");
    const compiled = (
      sourceQualifier
        ? compileBoundTutorProgramV3
        : extended
          ? compileBoundTutorProgramV2
          : compileBoundTutorProgram
    )(basic, { oracleId: physical.oracleId, definitionId: source.definitionId });
    if (!compiled.supported) fail("Unsupported tutor source program: " + compiled.reason);
    tutorSources.set(source.physicalId, compiled.program);
  }
  const tutorExecutor = extended
    ? (sourceQualifier ? createBoundTutorExecutorV3 : createBoundTutorExecutorV2)(
        basic,
        [...tutorSources.values()].map((program) => ({
          oracleId: program.oracleId,
          definitionId: program.definitionId,
        })),
      )
    : undefined;
  return supportScenarios
    ? prepareSupportKernelFactory(
        basic,
        { ...parsed, schemaVersion: "SourceBoundTurnAccessModel@4", supportScenarios },
        rules,
        onCompilerSpend,
        tutorSources,
        sourceQualifier ? 3 : extended ? 2 : undefined,
        tutorExecutor,
        permanentTutors,
      )
    : createPermissionKernelFactory(
        basic,
        { ...parsed, schemaVersion: "SourceBoundTurnAccessModel@3" },
        rules,
        onCompilerSpend,
        undefined,
        tutorSources,
        sourceQualifier ? 3 : extended ? 2 : undefined,
        tutorExecutor,
        permanentTutors,
      );
}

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
export function createSourceBoundTurnAccessPermanentTutorKernelFactory(
  basic: Basic,
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
  onCompilerSpend?: () => void,
) {
  return createPermanentTutorKernelFactory(basic, raw, rules, onCompilerSpend);
}
function createPermanentTutorKernelFactory(
  basic: Basic,
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
  onCompilerSpend?: () => void,
  startingFrames?: StartingFrameContext,
) {
  basic = structuredClone(basic);
  const { permanentTutorSources, ...parsed } = sourceBoundPermanentTutorInputSchema.parse(raw),
    programs = new Map<string, PermanentTutorProgram>();
  unique(
    permanentTutorSources.map((source) => source.physicalId),
    "permanent tutor source identities",
  );
  const expectedCommand = parsed.state.cards
    .filter(
      (card) => basic.cardFacts.find((fact) => fact.oracleId === card.oracleId)?.zone === "command",
    )
    .map((card) => card.physicalId)
    .sort();
  if (JSON.stringify([...parsed.state.command].sort()) !== JSON.stringify(expectedCommand))
    fail("Fresh command zone does not match commander identity");
  for (const source of permanentTutorSources) {
    const physical = parsed.state.cards.find((card) => card.physicalId === source.physicalId);
    if (!physical) fail("Unknown permanent tutor physical source");
    const compiled = (
      rules.permanentTutorPolicy
        ? compileBoundPermanentTutorProgramV2
        : compileBoundPermanentTutorProgram
    )(basic, { oracleId: physical.oracleId, definitionId: source.definitionId });
    if (!compiled.supported) fail("Unsupported permanent tutor source: " + compiled.reason);
    if (
      parsed.tutorSources.some((ref) => ref.physicalId === source.physicalId) ||
      parsed.manaSources.some((ref) => ref.physicalId === source.physicalId)
    )
      fail("Permanent tutor source has overlapping lifecycle declarations");
    programs.set(source.physicalId, compiled.program);
  }
  const refs = [...programs.values()].map((program) => ({
      oracleId: program.oracleId,
      definitionId: program.definitionId,
    })),
    context = {
      ...(rules.permanentTutorPolicy ? { policyVersion: 2 as const } : {}),
      programs,
      refs,
      executor: (rules.permanentTutorPolicy
        ? createBoundPermanentTutorExecutorV2
        : createBoundPermanentTutorExecutor)(basic, refs),
      ...(startingFrames ? { startingFrames } : {}),
    };
  return createTutorKernelFactory(
    basic,
    { ...parsed, schemaVersion: "SourceBoundTurnAccessModel@6" },
    rules,
    onCompilerSpend,
    true,
    context,
  );
}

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
export function createSourceBoundTurnAccessStartingFrameKernelFactory(
  basic: Basic & { snapshot: { contentHash: string } },
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
  onCompilerSpend?: () => void,
) {
  return createStartingFrameKernelFactory(basic, raw, rules, onCompilerSpend);
}
function createStartingFrameKernelFactory(
  basic: Basic & { snapshot: { contentHash: string } },
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
  onCompilerSpend?: () => void,
  startupProgress = false,
  physicalRecovery = false,
  physicalSupport = false,
  components?: ComponentContext,
) {
  basic = structuredClone(basic);
  const { startingFrames, ...selected } = (
      physicalSupport
        ? sourceBoundPhysicalSupportInputSchema
        : physicalRecovery
          ? sourceBoundPhysicalRecoveryInputSchema
          : startupProgress
            ? sourceBoundStartingFrameV2InputSchema
            : sourceBoundStartingFrameInputSchema
    ).parse(raw),
    {
      chanceEquivalence: _equivalence,
      recoveryModel: _recovery,
      sharedSupportModel: _shared,
      ...parsed
    } = selected as typeof selected & {
      chanceEquivalence?: "source-predicate-classes@1" | "oracle-classes@1";
      recoveryModel?: string;
      sharedSupportModel?: string;
    },
    executors: StartingFrameContext["executors"] = new Map(),
    bindings: StartingFrameContext["bindings"] = [];
  unique(
    startingFrames.map((frame) => frame.eventId),
    "bound starting frame event identities",
  );
  for (const frame of startingFrames) {
    const input = structuredClone(frame.input) as ComboReadinessInput;
    if (
      !input?.basic ||
      hash(input.basic.cardFacts) !== hash(basic.cardFacts) ||
      input.basic.snapshot?.contentHash !== basic.snapshot.contentHash
    )
      fail("Starting frame source facts or snapshot identity mismatch");
    if (
      !physicalRecovery &&
      parsed.supportScenarios?.some(
        (declaration) =>
          declaration.eventId === frame.eventId && declaration.scenario.kind === "recover",
      )
    )
      fail("Bound starting-frame recovery requires physical state revalidation after restoration");
    const executor = createComboStartingFrameExecutor(
        input,
        frame.program,
        rules.dynamicTutorPolicy || components?.dynamic?.equipmentProtection
          ? {
              ...(rules.dynamicTutorPolicy
                ? { dynamicTutorPolicy: rules.dynamicTutorPolicy, sourceBasic: basic }
                : {}),
              ...(components?.dynamic?.equipmentProtection
                ? {
                    equipment: {
                      bindingHash: components?.dynamic?.equipmentProtection.executor.bindingHash,
                      hasteFor: (state, id) =>
                        Boolean(
                          components?.dynamic?.equipmentProtection?.programs.size &&
                          components?.dynamic?.equipmentProtection.executor
                            .keywordsFor(state as EquipmentProtectionState, id)
                            .includes("haste"),
                        ),
                    },
                  }
                : {}),
            }
          : undefined,
      ),
      event = parsed.events.find((event) => event.eventId === frame.eventId);
    if (!event) fail("Bound starting frame has no declared event");
    if (
      frame.program.rulesVerdict !== "accepted" ||
      frame.program.reasonCodes.length ||
      frame.program.startupPayment.status !== "known" ||
      frame.program.slots.some(
        (slot) =>
          slot.zones.length !== 1 ||
          !["hand", "battlefield", "graveyard", "command"].includes(slot.zones[0]),
      )
    )
      fail("Unsupported bound starting frame requirements");
    if (hash(event.manaCosts) !== hash([frame.program.startupPayment.expression]))
      fail("Starting frame payment differs from bound source payment");
    const expected = frame.program.slots.flatMap((slot) =>
        Array.from({ length: slot.quantity }, () => ({
          zone: slot.zones[0],
          physicalIds: parsed.state.cards
            .filter((card) => slot.oracleIds.includes(card.oracleId))
            .map((card) => card.physicalId)
            .sort(),
        })),
      ),
      normalize = (slots: Array<{ zone: string; physicalIds: string[] }>) =>
        slots
          .map((slot) => ({ ...slot, physicalIds: [...slot.physicalIds].sort() }))
          .sort((a, b) => hash(a).localeCompare(hash(b)));
    if (hash(normalize(expected)) !== hash(normalize(event.slots)))
      fail("Starting frame slots differ from original source regions or quantities");
    executors.set(frame.eventId, executor);
    bindings.push({
      eventId: frame.eventId,
      programHash: executor.programHash,
      inputHash: hash(input),
    });
  }
  return createPermanentTutorKernelFactory(
    basic,
    { ...parsed, schemaVersion: "SourceBoundTurnAccessModel@7" },
    rules,
    onCompilerSpend,
    {
      executors,
      ...(components ? { components } : {}),
      ...(physicalSupport ? { physicalSupport: true as const } : {}),
      bindings: bindings.sort((a, b) => a.eventId.localeCompare(b.eventId)),
      ...(physicalRecovery ? { physicalRecovery: true as const } : {}),
      ...(startupProgress
        ? {
            startupProgress: true as const,
            classPolicy: _equivalence,
            repeatedNames: new Set(
              basic.cardFacts
                .map((fact) => fact.faces.find((face) => face.faceIndex === 0)?.name ?? fact.name)
                .filter(
                  (name) =>
                    basic.cardFacts
                      .filter(
                        (fact) =>
                          (fact.faces.find((face) => face.faceIndex === 0)?.name ?? fact.name) ===
                          name,
                      )
                      .reduce((n, fact) => n + fact.quantity, 0) > 1,
                ),
            ),
            countTypes: [
              ...new Set(
                startingFrames.flatMap((frame) =>
                  frame.program.conditions.flatMap((condition) =>
                    condition.predicate?.kind === "battlefield-count"
                      ? [condition.predicate.cardType]
                      : [],
                  ),
                ),
              ),
            ].sort(),
          }
        : {}),
    },
  );
}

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
export function createSourceBoundTurnAccessStartingFrameV2KernelFactory(
  basic: Basic & { snapshot: { contentHash: string } },
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
  onCompilerSpend?: () => void,
) {
  const parsed = sourceBoundStartingFrameV2InputSchema.parse(raw);
  return createStartingFrameKernelFactory(basic, parsed, rules, onCompilerSpend, true);
}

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
type PhysicalRecoveryOptions = Omit<Parameters<typeof createBoundManaExecutor>[0], "basic"> & {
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
export function createBoundPhysicalRecoveryExecutor(
  rawBasic: Basic,
  options: PhysicalRecoveryOptions,
) {
  return createPhysicalRecoveryExecutor(rawBasic, options, false);
}
export function createBoundComponentPhysicalRecoveryExecutor(
  rawBasic: Basic,
  options: PhysicalRecoveryOptions,
) {
  return createPhysicalRecoveryExecutor(rawBasic, options, true);
}
function declaredDynamicBody(
  basic: Basic,
  options: PhysicalRecoveryOptions,
  oracleId: string,
  faceIndex: number,
) {
  return Boolean(
    options.additionalTutorPolicy &&
    options.dynamicTutorSources?.some((ref) => {
      if (ref.oracleId !== oracleId) return false;
      const c = compileBoundDynamicTutorProgram(basic, ref);
      return c.supported && c.program.faceIndex === faceIndex;
    }),
  );
}
function createPhysicalRecoveryExecutor(
  rawBasic: Basic,
  options: PhysicalRecoveryOptions,
  componentBodies: boolean,
) {
  if (
    options.additionalTutorPolicy !== undefined &&
    (!componentBodies || options.additionalTutorPolicy !== BOUND_ADDITIONAL_TUTOR_POLICY.version)
  )
    throw Error("Unknown extended recovery lifecycle");
  const selectedPolicy = options.additionalTutorPolicy
    ? PHYSICAL_COMPONENT_ADDITIONAL_RECOVERY_POLICY
    : componentBodies
      ? PHYSICAL_COMPONENT_RECOVERY_POLICY
      : PHYSICAL_RECOVERY_POLICY;
  const basic = structuredClone(rawBasic),
    declaration = supportDeclarationSchema.parse(options.declaration);
  if (declaration.scenario.kind !== "recover")
    throw new Error("Physical recovery requires a recovery declaration");
  const scenario = declaration.scenario,
    population = structuredClone(options.population),
    byPhysical = new Map(population.map((card) => [card.physicalId, card.oracleId]));
  if (
    byPhysical.size !== population.length ||
    declaration.sourcePhysicalId === scenario.targetPhysicalId
  )
    throw new Error("Invalid distinct physical recovery identities");
  const sourceId = byPhysical.get(declaration.sourcePhysicalId),
    targetId = byPhysical.get(scenario.targetPhysicalId),
    source = basic.cardFacts.find((fact) => fact.oracleId === sourceId),
    target = basic.cardFacts.find((fact) => fact.oracleId === targetId),
    card = basic.intrinsicCapabilities.cards.find((card) => card.oracleId === sourceId),
    binding = card?.abilities.find((binding) => binding.definitionId === declaration.definitionId);
  if (!source || !target || !card || !binding)
    throw new Error("Unbound physical recovery source or target");
  const ability = card.profile.abilities[Number(binding.pointer.split("/")[2])],
    face = source.faces.find((face) => face.faceIndex === ability.origin.faceIndex)!;
  if (!("queries" in ability) || !("quantities" in ability) || !("instructions" in ability))
    throw new Error("Physical recovery requires the complete bound instruction grammar");
  const instructions = ability.instructions.filter((instruction) => "operation" in instruction);
  if (instructions.length !== ability.instructions.length)
    throw new Error("Physical recovery does not support legacy instruction grammar");
  if (declaration.alternativeDefinitionId)
    throw new Error("Physical recovery alternative payment needs explicit cost-object choices");
  if (
    source.faces.length !== 1 ||
    card.profile.abilities.some(
      (other) =>
        other !== ability &&
        !(
          other.kind === "static" &&
          "instructions" in other &&
          other.instructions.every(
            (instruction) => "operation" in instruction && instruction.operation === "keyword",
          )
        ),
    )
  )
    throw new Error("Physical recovery source has additional unresolved obligations");
  if (ability.kind !== "spell" && ability.kind !== "triggered" && ability.kind !== "activated")
    throw new Error("Unsupported physical recovery operation kind");
  if (ability.kind !== "activated" && (!face.manaCost || face.cardTypes.includes("Land")))
    throw new Error("Physical recovery source deployment requires an explicit cast payment");
  const moves = instructions.filter((instruction) => instruction.operation === "move-zone");
  if (moves.length !== 1 || !("queries" in ability) || !("quantities" in ability))
    throw new Error("Physical recovery needs one complete bound move");
  const targetQueries = ability.queries.filter(
    (query) =>
      moves[0].queryKeys.includes(query.queryKey) &&
      query.kind === "objects" &&
      query.location.kind === "zone" &&
      query.location.zone === "graveyard",
  );
  if (
    targetQueries.length !== 1 ||
    targetQueries.some(
      (query) => query.kind !== "objects" || !["target", "chosen"].includes(query.selection),
    ) ||
    moves[0].quantityKeys.some(
      (key) =>
        !ability.quantities.some(
          (quantity) =>
            quantity.quantityKey === key && quantity.kind === "constant" && quantity.value === 1,
        ),
    )
  )
    throw new Error("Physical recovery needs one singular declared target");
  for (const instruction of instructions)
    if (
      instruction.operation === "lose-life" &&
      (!/^You lose life /i.test(instruction.statement) ||
        !instruction.queryKeys.some((key) =>
          ability.queries.some(
            (query) =>
              query.queryKey === key && query.kind === "players" && query.players === "you",
          ),
        ))
    )
      throw new Error("Physical recovery life payment is not bound to its controller");
  if (
    ability.kind === "spell" &&
    face.cardTypes.some((type) =>
      ["Artifact", "Creature", "Enchantment", "Planeswalker", "Battle", "Land"].includes(type),
    )
  )
    throw new Error("Physical recovery permanent casting needs an entry program");
  const resolved = resolveAndVerifyPinnedRules(options.reference, options.reader);
  for (const rule of selectedPolicy.rules)
    if (!resolved.allowedRuleSet.has(rule))
      throw new Error("Physical recovery rule basis is incomplete: " + rule);
  const mana = createBoundManaExecutor({
      ...options,
      basic,
      sourcePolicy: "BoundManaSourcePolicy@3",
    }),
    ref = { oracleId: source.oracleId, definitionId: declaration.definitionId },
    operation = {
      kind: "recover" as const,
      targetOracleId: target.oracleId,
      recastToBattlefield: scenario.recastToBattlefield,
    };
  function counts(state: ManaWindowState): PlanWindowState {
    const result: PlanWindowState = {
      hand: {},
      battlefield: {},
      graveyard: {},
      exile: {},
      command: {},
      tapped: {},
      readyToTap: {},
      mana: { ...state.mana },
      life: state.life,
    };
    for (const zone of ["hand", "battlefield", "graveyard", "exile", "command"] as const)
      for (const id of state[zone]) {
        const oracle = byPhysical.get(id)!;
        result[zone]![oracle] = (result[zone]![oracle] ?? 0) + 1;
      }
    for (const id of state.battlefield) {
      const oracle = byPhysical.get(id)!,
        permanent = state.permanents[id],
        fact = basic.cardFacts.find((fact) => fact.oracleId === oracle)!;
      if (permanent.tapped) result.tapped[oracle] = (result.tapped[oracle] ?? 0) + 1;
      else if (
        !fact.faces
          .find((face) => face.faceIndex === permanent.faceIndex)!
          .cardTypes.includes("Creature") ||
        fact.keywords.includes("Haste") ||
        Boolean(
          options.dynamicTutorPolicy &&
          getDynamicTutorCharacteristics(basic, state as DynamicTutorState, id).haste,
        ) ||
        permanent.controllerSinceTurn < state.turn
      )
        result.readyToTap![oracle] = (result.readyToTap![oracle] ?? 0) + 1;
    }
    return result;
  }
  const probe: PlanWindowState = {
    hand: {},
    battlefield: {},
    graveyard: { [target.oracleId]: 1 },
    command: {},
    tapped: {},
    readyToTap: {},
    mana: { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 },
    life: 40,
  };
  probe[ability.kind === "activated" ? "battlefield" : "hand"][source.oracleId] = 1;
  if (ability.kind === "activated") probe.readyToTap![source.oracleId] = 1;
  const eager = executeBoundSupportUseV3(basic, probe, ref, operation);
  if (eager.unsupported) throw new Error("Unsupported physical recovery source: " + eager.reason);
  const destination =
      instructions.find((instruction) => instruction.operation === "move-zone")?.statement ?? "",
    targetEnters =
      /\b(?:on)?to the battlefield\b/i.test(destination) || scenario.recastToBattlefield;
  if (/\b(?:tapped|untapped|copy|copies|counters?|transformed|face down)\b/i.test(destination))
    throw new Error("Recovery effect needs additional entry-state transitions");
  let entersTapped = false;
  if (targetEnters) {
    const compiled = mana.compile({ oracleId: target.oracleId, faceIndex: 0 });
    if (compiled.supported && compiled.program.sourceKind !== "ritual")
      entersTapped = compiled.program.entersTapped;
    else {
      const candidates = basic.intrinsicCapabilities.cards
          .find((card) => card.oracleId === target.oracleId)!
          .abilities.map((binding) =>
            (options.permanentTutorPolicy
              ? compileBoundPermanentTutorProgramV2
              : compileBoundPermanentTutorProgram)(basic, {
              oracleId: target.oracleId,
              definitionId: binding.definitionId,
            }),
          ),
        supported = candidates.find(
          (result) =>
            result.supported &&
            (result.program.sourceMode === "activated" || result.program.optionalSearch),
        );
      if (!supported) {
        if (!componentBodies)
          throw new Error("Recovery target entry obligations require a complete lifecycle program");
        const body = compileBoundComponentProgram(basic, {
          oracleId: target.oracleId,
          faceIndex: 0,
        });
        if (!body.supported)
          throw new Error("Recovery component entry obligations: " + body.reason);
        entersTapped = body.program.entersTapped;
      }
    }
  }
  const closedBattlefieldBodies = new Map<string, boolean>();
  function hasClosedBattlefieldBody(oracleId: string, faceIndex: number) {
    const key = oracleId + ":" + faceIndex,
      cached = closedBattlefieldBodies.get(key);
    if (cached !== undefined) return cached;
    if (oracleId === sourceId && faceIndex === face.faceIndex) {
      closedBattlefieldBodies.set(key, true);
      return true;
    }
    const compiled = mana.compile({ oracleId, faceIndex });
    let closed = compiled.supported && compiled.program.sourceKind !== "ritual";
    if (!closed) {
      const bindings =
        basic.intrinsicCapabilities.cards.find((card) => card.oracleId === oracleId)?.abilities ??
        [];
      closed = bindings.some((binding) => {
        const compiled = (
          options.permanentTutorPolicy
            ? compileBoundPermanentTutorProgramV2
            : compileBoundPermanentTutorProgram
        )(basic, { oracleId, definitionId: binding.definitionId });
        return compiled.supported && compiled.program.faceIndex === faceIndex;
      });
    }
    if (!closed && componentBodies)
      closed = compileBoundComponentProgram(basic, { oracleId, faceIndex }).supported;
    if (!closed && options.dynamicTutorPolicy && options.dynamicEntryOracleIds?.includes(oracleId))
      closed = compileBoundDynamicTutorEntryProgram(basic, oracleId).supported;
    if (!closed) closed = declaredDynamicBody(basic, options, oracleId, faceIndex);
    closedBattlefieldBodies.set(key, closed);
    return closed;
  }
  const bindingHash = hash({
    policy: selectedPolicy,
    declaration,
    population,
    facts: basic.cardFacts,
    profiles: basic.intrinsicCapabilities.cards,
    rules: resolved.reference,
    ...(options.dynamicTutorPolicy
      ? { dynamicTutorPolicy: BOUND_DYNAMIC_TUTOR_EXECUTION_POLICY }
      : {}),
  });
  return {
    bindingHash,
    execute(
      initial: ManaWindowState,
      startupCosts: string[],
      restartFrame?: ReturnType<typeof createComboStartingFrameExecutor>,
    ) {
      mana.validateState(initial);
      if (
        hash([...initial.cards].sort((a, b) => a.physicalId.localeCompare(b.physicalId))) !==
        hash([...population].sort((a, b) => a.physicalId.localeCompare(b.physicalId)))
      )
        throw new Error("Physical recovery population binding mismatch");
      const resolutions: Array<{ state: ManaWindowState; evidenceIds: string[] }> = [],
        transitions: Array<{ state: ManaWindowState; evidenceIds: string[] }> = [],
        body = {
          schemaVersion: options.additionalTutorPolicy
            ? ("BoundPhysicalRecoveryWindow@3" as const)
            : componentBodies
              ? ("BoundPhysicalRecoveryWindow@2" as const)
              : ("BoundPhysicalRecoveryWindow@1" as const),
          visibility: "internal" as const,
          scope: selectedPolicy.scope,
          policyVersion: selectedPolicy.version,
          bindingHash,
          inputHash: hash({
            bindingHash,
            initial,
            startupCosts,
            restartFrameHash: restartFrame?.programHash ?? null,
          }),
        };
      const finish = (status: "ready" | "not-ready" | "unsupported", reasonCodes: string[]) => ({
        ...body,
        status,
        reasonCodes,
        resolutions,
        transitions: status === "unsupported" ? [] : transitions,
      });
      if (
        initial.battlefield.some(
          (id) => !hasClosedBattlefieldBody(byPhysical.get(id)!, initial.permanents[id].faceIndex),
        )
      )
        return finish("unsupported", ["unmodeled-battlefield-recovery-obligation"]);
      if (!initial.battlefield.includes(scenario.targetPhysicalId))
        return finish("not-ready", ["declared-removed-target-not-on-battlefield"]);
      if (scenario.threatRemoval === "destroy" && target.keywords.includes("Indestructible"))
        return finish("unsupported", [
          "declared-destruction-is-prevented-by-native-indestructible",
        ]);
      if (ability.kind === "activated") {
        const permanent = initial.permanents[declaration.sourcePhysicalId];
        if (!permanent || permanent.faceIndex !== face.faceIndex)
          return finish("not-ready", ["physical-recovery-source-absent"]);
        if (
          "costs" in ability &&
          ability.costs.some((cost) => cost.kind === "tap-source") &&
          (permanent.tapped ||
            (face.cardTypes.includes("Creature") &&
              !source.keywords.includes("Haste") &&
              !(
                options.dynamicTutorPolicy &&
                getDynamicTutorCharacteristics(
                  basic,
                  initial as DynamicTutorState,
                  declaration.sourcePhysicalId,
                ).haste
              ) &&
              permanent.controllerSinceTurn >= initial.turn))
        )
          return finish("not-ready", ["physical-recovery-source-not-ready"]);
      } else if (!initial.hand.includes(declaration.sourcePhysicalId))
        return finish("not-ready", ["physical-recovery-source-not-in-hand"]);
      else if (
        initial.phase !== "main" &&
        !face.cardTypes.includes("Instant") &&
        !source.keywords.includes("Flash")
      )
        return finish("not-ready", ["physical-recovery-source-cannot-cast-in-response"]);
      if (restartFrame && restartFrame.startupPaymentHash !== hash(startupCosts))
        throw new Error("Recovery startup payment binding mismatch");
      const initialFrame = restartFrame?.execute(initial);
      if (initialFrame?.status === "unsupported")
        return finish("unsupported", initialFrame.reasonCodes);
      if (initialFrame && initialFrame.status !== "ready")
        return finish("not-ready", ["initial-source-starting-frame-not-met"]);
      const project = (state: PlanWindowState) =>
        ["hand", "battlefield", "graveyard", "exile", "command"].map((zone) =>
          basic.cardFacts.map((fact) => state[zone as "hand"]?.[fact.oracleId] ?? 0),
        );
      for (const paid of initialFrame
        ? initialFrame.transitions.map((row) => row.state)
        : payWindowCosts(counts(initial), startupCosts)) {
        const removed = structuredClone(initial);
        removed.mana = paid.mana;
        removed.life = paid.life;
        removed.battlefield = removed.battlefield.filter((id) => id !== scenario.targetPhysicalId);
        delete removed.permanents[scenario.targetPhysicalId];
        removed[scenario.threatRemoval === "destroy" ? "graveyard" : "exile"].push(
          scenario.targetPhysicalId,
        );
        if (options.dynamicTutorPolicy)
          Object.assign(
            removed,
            reconcileDynamicTutorState(
              basic,
              initial as DynamicTutorState,
              removed as DynamicTutorState,
              [scenario.targetPhysicalId],
            ),
          );
        if (!removed.graveyard.includes(scenario.targetPhysicalId)) continue;
        const result = executeBoundSupportUseV3(basic, counts(removed), ref, operation);
        if (result.unsupported)
          return finish("unsupported", [
            result.reason ?? "unsupported-physical-recovery-operation",
          ]);
        for (const row of result.transitions) {
          const next = structuredClone(removed);
          next.mana = row.state.mana;
          next.life = row.state.life;
          const move = (
            id: string,
            from: "hand" | "graveyard",
            to: "hand" | "battlefield" | "graveyard",
          ) => {
            if (!next[from].includes(id))
              throw new Error("Physical recovery source zone underflow");
            next[from] = next[from].filter((value) => value !== id);
            next[to].push(id);
          };
          if (ability.kind === "activated") {
            if ("costs" in ability && ability.costs.some((cost) => cost.kind === "tap-source"))
              next.permanents[declaration.sourcePhysicalId].tapped = true;
          } else {
            move(
              declaration.sourcePhysicalId,
              "hand",
              ability.kind === "triggered" ? "battlefield" : "graveyard",
            );
            if (ability.kind === "triggered")
              next.permanents[declaration.sourcePhysicalId] = {
                faceIndex: face.faceIndex,
                enteredTurn: next.turn,
                controllerSinceTurn: next.turn,
                tapped: false,
              };
          }
          move(scenario.targetPhysicalId, "graveyard", targetEnters ? "battlefield" : "hand");
          if (targetEnters)
            next.permanents[scenario.targetPhysicalId] = {
              faceIndex: 0,
              enteredTurn: next.turn,
              controllerSinceTurn: next.turn,
              tapped: entersTapped,
            };
          for (const id of [declaration.sourcePhysicalId, scenario.targetPhysicalId])
            if (next.battlefield.includes(id)) {
              const face = basic.cardFacts
                .find((fact) => fact.oracleId === byPhysical.get(id))!
                .faces.find((face) => face.faceIndex === next.permanents[id].faceIndex)!;
              if (
                face.supertypes.includes("Legendary") &&
                next.battlefield.some(
                  (other) =>
                    other !== id &&
                    basic.cardFacts
                      .find((fact) => fact.oracleId === byPhysical.get(other))!
                      .faces.find((face) => face.faceIndex === next.permanents[other].faceIndex)!
                      .name === face.name,
                )
              )
                return finish("unsupported", ["recovery-entry-needs-legend-rule-choice"]);
            }
          if (options.dynamicTutorPolicy) {
            Object.assign(
              next,
              reconcileDynamicTutorState(
                basic,
                removed as DynamicTutorState,
                next as DynamicTutorState,
              ),
            );
            if (ability.kind === "triggered") {
              const entry = compileBoundDynamicTutorEntryProgram(basic, source.oracleId);
              if (!entry.supported)
                return finish("unsupported", ["recovery-source-entry-receipt-unmodeled"]);
              const p = next.permanents[declaration.sourcePhysicalId];
              (next as DynamicTutorState).dynamicEntryReceipts ??= {};
              (next as DynamicTutorState).dynamicEntryReceipts![declaration.sourcePhysicalId] = {
                entryProgramHash: entry.program.programHash,
                faceIndex: p.faceIndex,
                enteredTurn: p.enteredTurn,
                controllerSinceTurn: p.controllerSinceTurn,
              };
            }
            mana.validateState(next);
          }
          validatePhysicalAccessState(basic, next);
          if (hash(project(counts(next))) !== hash(project(row.state)))
            return finish("unsupported", ["recovery-count-operation-has-unmapped-physical-costs"]);
          resolutions.push({ state: structuredClone(next), evidenceIds: [...row.evidenceIds] });
          if (resolutions.length > selectedPolicy.maximumStates)
            throw new Error("Physical recovery resolution budget exceeded; no partial result");
          if (!next.battlefield.includes(scenario.targetPhysicalId)) continue;
          if (restartFrame) {
            const restart = restartFrame.execute(next);
            if (restart.programHash !== restartFrame.programHash)
              throw new Error("Recovery restart frame binding mismatch");
            if (restart.status === "unsupported") return finish("unsupported", restart.reasonCodes);
            for (const paid of restart.transitions)
              transitions.push({ state: paid.state, evidenceIds: [...row.evidenceIds] });
          } else
            for (const remaining of payWindowCosts(counts(next), startupCosts))
              transitions.push({
                state: { ...structuredClone(next), mana: remaining.mana, life: remaining.life },
                evidenceIds: [...row.evidenceIds],
              });
          if (transitions.length > selectedPolicy.maximumStates)
            throw new Error("Physical recovery restart budget exceeded; no partial result");
        }
      }
      return finish(
        transitions.length ? "ready" : "not-ready",
        transitions.length ? [] : ["physical-restoration-or-restart-not-met"],
      );
    },
  };
}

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
export function createSourceBoundTurnAccessPhysicalRecoveryKernelFactory(
  basic: Basic & { snapshot: { contentHash: string } },
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
  onCompilerSpend?: () => void,
) {
  const parsed = sourceBoundPhysicalRecoveryInputSchema.parse(raw);
  return createStartingFrameKernelFactory(basic, parsed, rules, onCompilerSpend, true, true);
}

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
export function createBoundComponentExecutor(
  rawBasic: Basic,
  options: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic" | "sourcePolicy"> & {
    componentSources: Array<{ oracleId: string; faceIndex: number }>;
  },
) {
  const basic = structuredClone(rawBasic),
    refs = structuredClone(options.componentSources),
    programs = new Map<
      string,
      Extract<ReturnType<typeof compileBoundComponentProgram>, { supported: true }>["program"]
    >();
  for (const ref of refs) {
    const key = JSON.stringify([ref.oracleId, ref.faceIndex]);
    if (programs.has(key)) throw new Error("Duplicate component program identity");
    const compiled = compileBoundComponentProgram(basic, ref);
    if (!compiled.supported) throw new Error("Unsupported component lifecycle: " + compiled.reason);
    programs.set(key, compiled.program);
  }
  const mana = createBoundManaExecutor({
      ...options,
      basic,
      componentSources: refs,
      sourcePolicy: "BoundManaSourcePolicy@3",
    }),
    resolved = resolveAndVerifyPinnedRules(options.reference, options.reader),
    bindingHash = hash({
      policy: BOUND_COMPONENT_DEPLOYMENT_POLICY,
      programs: [...programs.values()].map((program) => program.programHash).sort(),
      facts: basic.cardFacts,
      profiles: basic.intrinsicCapabilities.cards,
      rules: resolved.reference,
      ...(options.dynamicTutorPolicy
        ? { dynamicTutorPolicy: BOUND_DYNAMIC_TUTOR_EXECUTION_POLICY }
        : {}),
    });
  return {
    bindingHash,
    programHashes: [...programs.values()].map((program) => program.programHash).sort(),
    execute(initial: PermanentTutorState, rawAction: { physicalId: string; faceIndex: number }) {
      mana.validateState(initial);
      const action = z.strictObject({ physicalId: id, faceIndex: count }).parse(rawAction),
        cards = new Map(initial.cards.map((card) => [card.physicalId, card.oracleId])),
        oracleId = cards.get(action.physicalId);
      if (!oracleId) throw new Error("Unknown physical component identity");
      const program = programs.get(JSON.stringify([oracleId, action.faceIndex]));
      if (!program) throw new Error("Unbound component deployment program");
      const body = {
          schemaVersion: "BoundComponentDeployment@1" as const,
          visibility: "internal" as const,
          policyVersion: BOUND_COMPONENT_DEPLOYMENT_POLICY.version,
          scope: BOUND_COMPONENT_DEPLOYMENT_POLICY.scope,
          bindingHash,
          programHash: program.programHash,
          inputHash: hash({ bindingHash, initial, action }),
          evidenceIds: [...program.evidenceIds],
        },
        finish = (
          transitions: PermanentTutorState[],
          unsupported = false,
          reason: string | null = null,
        ) => ({
          ...body,
          transitions,
          unsupported,
          reason,
          assumptions: [
            "Only the printed deployment resolves; declared activated abilities are not used and unknown automatic effects are not skipped.",
            "This validates a supplied reached state, not its arrival probability or later route execution.",
          ],
        });
      for (const physicalId of initial.command)
        if (
          basic.cardFacts.find((fact) => fact.oracleId === cards.get(physicalId))!.zone !==
          "command"
        )
          throw new Error("Invalid command-zone component identity");
      if (
        !initial.turn ||
        initial.phase !== "main" ||
        (!initial.hand.includes(action.physicalId) && !initial.command.includes(action.physicalId))
      )
        return finish([]);
      const fact = basic.cardFacts.find((fact) => fact.oracleId === oracleId)!,
        casts = initial.commanderCasts?.[action.physicalId];
      if (fact.zone === "command" && (!Number.isSafeInteger(casts) || casts! < 0))
        return finish(
          [],
          true,
          "Commander component needs explicit prior command-zone cast history",
        );
      const fromCommand = initial.command.includes(action.physicalId),
        tax = fromCommand ? 2 * casts! : 0;
      if (!Number.isSafeInteger(tax) || (fromCommand && !Number.isSafeInteger(casts! + 1)))
        throw new Error("Component commander cast count exceeds exact integer support");
      if (
        program.legendary &&
        initial.battlefield.some(
          (physicalId) =>
            basic.cardFacts
              .find((fact) => fact.oracleId === cards.get(physicalId))!
              .faces.find((face) => face.faceIndex === initial.permanents[physicalId].faceIndex)!
              .name === program.name,
        )
      )
        return finish([], true, "Component entry requires an explicit legend-rule choice");
      // Reuse the existing mana lifecycle check before spending anything, without
      // advancing the turn. Unknown present effects cannot be erased by casting.
      for (const physicalId of initial.battlefield) {
        const ref = {
            oracleId: cards.get(physicalId)!,
            faceIndex: initial.permanents[physicalId].faceIndex,
          },
          compiled = mana.compile(ref);
        if (
          !compiled.supported &&
          !programs.has(JSON.stringify([ref.oracleId, ref.faceIndex])) &&
          !options.permanentTutorSources?.some((source) => source.oracleId === ref.oracleId)
        )
          return finish([], true, "Unmodeled battlefield component obligation");
      }
      const transitions = payWindowCosts(
        {
          hand: {},
          battlefield: {},
          graveyard: {},
          command: {},
          tapped: {},
          mana: initial.mana,
          life: initial.life,
        },
        [program.deploymentCost, ...(fromCommand ? ["{" + tax + "}"] : [])],
      ).map((paid) => {
        const next = structuredClone(initial);
        next.mana = paid.mana;
        next.life = paid.life;
        next.hand = next.hand.filter((id) => id !== action.physicalId);
        next.command = next.command.filter((id) => id !== action.physicalId);
        next.battlefield.push(action.physicalId);
        next.permanents[action.physicalId] = {
          faceIndex: program.faceIndex,
          enteredTurn: next.turn,
          controllerSinceTurn: next.turn,
          tapped: program.entersTapped,
        };
        if (fromCommand) next.commanderCasts![action.physicalId]++;
        mana.validateState(next);
        return next;
      });
      return finish(transitions);
    },
  };
}
export const BOUND_COMPONENT_EXECUTION_POLICY = Object.freeze({
  ...BOUND_COMPONENT_DEPLOYMENT_POLICY,
  version: "BoundComponentExecutionPolicy@1",
  companionScope: "bound-complete-program-hashes-and-current-face",
  declarations: "immutable-after-preparation",
});
export function createBoundComponentExecutorV2(
  rawBasic: Basic,
  options: Parameters<typeof createBoundComponentExecutor>[1],
) {
  const basic = structuredClone(rawBasic),
    componentSources = structuredClone(options.componentSources),
    companions = structuredClone(options.permanentTutorSources ?? []),
    base = createBoundComponentExecutor(basic, {
      ...options,
      componentSources,
      permanentTutorSources: companions,
    }),
    companionPrograms = companions.map((ref) => {
      const compiled = (
        options.permanentTutorPolicy
          ? compileBoundPermanentTutorProgramV2
          : compileBoundPermanentTutorProgram
      )(basic, ref);
      if (!compiled.supported)
        throw new Error("Unsupported component companion: " + compiled.reason);
      return compiled.program;
    }),
    bindingHash = hash({
      policy: BOUND_COMPONENT_EXECUTION_POLICY,
      baseBindingHash: base.bindingHash,
      companionProgramHashes: [
        ...new Set(companionPrograms.map((program) => program.programHash)),
      ].sort(),
    }),
    companionOracles = new Set(companionPrograms.map((program) => program.oracleId)),
    faces = new Set(
      [...componentSources, ...companionPrograms].map((ref) => ref.oracleId + ":" + ref.faceIndex),
    );
  return {
    bindingHash,
    programHashes: [
      ...new Set([
        ...base.programHashes,
        ...companionPrograms.map((program) => program.programHash),
        hash(BOUND_COMPONENT_EXECUTION_POLICY),
      ]),
    ].sort(),
    execute(initial: PermanentTutorState, action: Parameters<typeof base.execute>[1]) {
      const result = base.execute(initial, action),
        wrongFace = initial.battlefield.some((id) => {
          const oracleId = initial.cards.find((card) => card.physicalId === id)!.oracleId;
          return (
            companionOracles.has(oracleId) &&
            !faces.has(oracleId + ":" + initial.permanents[id].faceIndex)
          );
        });
      return {
        ...result,
        schemaVersion: "BoundComponentDeployment@2" as const,
        policyVersion: BOUND_COMPONENT_EXECUTION_POLICY.version,
        bindingHash,
        inputHash: hash({ bindingHash, initial, action }),
        ...(wrongFace
          ? {
              transitions: [],
              unsupported: true,
              reason: "Component companion has an unbound current face",
            }
          : {}),
      };
    },
  };
}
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
export function createSourceBoundTurnAccessPhysicalSupportKernelFactory(
  basic: Basic & { snapshot: { contentHash: string } },
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
  onCompilerSpend?: () => void,
) {
  const parsed = sourceBoundPhysicalSupportInputSchema.parse(raw);
  return createStartingFrameKernelFactory(basic, parsed, rules, onCompilerSpend, true, true, true);
}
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
export function createSourceBoundTurnAccessComponentKernelFactory(
  rawBasic: Basic & { snapshot: { contentHash: string } },
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
  onCompilerSpend?: () => void,
) {
  return createComponentKernelFactory(rawBasic, raw, rules, onCompilerSpend, false);
}
export function createSourceBoundTurnAccessComponentSupportKernelFactory(
  rawBasic: Basic & { snapshot: { contentHash: string } },
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
  onCompilerSpend?: () => void,
) {
  if (rules.permanentTutorPolicy)
    throw new Error("Extended permanent tutors require the explicit V2 component factory");
  return createComponentKernelFactory(rawBasic, raw, rules, onCompilerSpend, true);
}
function createComponentKernelFactory(
  rawBasic: Basic & { snapshot: { contentHash: string } },
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
  onCompilerSpend: (() => void) | undefined,
  withSupport: boolean,
  dynamic?: DynamicPlannerContext,
) {
  const basic = structuredClone(rawBasic),
    selected = (
      withSupport ? sourceBoundComponentSupportInputSchema : sourceBoundComponentInputSchema
    ).parse(raw),
    { componentSources, componentModel: _model, ...shared } = selected,
    { componentSupportModel: _support, ...parsed } = shared as typeof shared & {
      componentSupportModel?: string;
    };
  if (!withSupport && parsed.supportScenarios?.length)
    throw new Error(
      "Component deployments require a matching physical support extension before threat scenarios can be selected",
    );
  unique(
    componentSources.map((ref) => ref.physicalId),
    "component physical source identities",
  );
  const programs: ComponentContext["programs"] = new Map();
  for (const source of componentSources) {
    const card = parsed.state.cards.find((card) => card.physicalId === source.physicalId);
    if (!card) throw new Error("Unknown physical component source");
    if (
      [
        ...parsed.manaSources,
        ...parsed.permanentTutorSources,
        ...parsed.tutorSources,
        ...parsed.permissionSources,
        ...parsed.sources,
      ].some((ref) => ref.physicalId === source.physicalId)
    )
      throw new Error("Component source has overlapping lifecycle declarations");
    const compiled = compileBoundComponentProgram(basic, {
      oracleId: card.oracleId,
      faceIndex: source.faceIndex,
    });
    if (!compiled.supported) throw new Error("Unsupported declared component: " + compiled.reason);
    programs.set(source.physicalId, compiled.program);
  }
  const refs = [
      ...new Map(
        [...programs.values()].map((program) => [
          program.oracleId + ":" + program.faceIndex,
          { oracleId: program.oracleId, faceIndex: program.faceIndex },
        ]),
      ).values(),
    ],
    permanentTutorSources = parsed.permanentTutorSources.map((source) => {
      const card = parsed.state.cards.find((card) => card.physicalId === source.physicalId);
      if (!card) throw new Error("Unknown permanent tutor component companion");
      return { oracleId: card.oracleId, definitionId: source.definitionId };
    }),
    components = {
      programs,
      refs,
      ...(dynamic ? { dynamic } : {}),
      ...(withSupport ? { withSupport: true as const } : {}),
      executor: (withSupport ? createBoundComponentExecutorV2 : createBoundComponentExecutor)(
        basic,
        {
          ...rules,
          componentSources: refs,
          ...(permanentTutorSources.length ? { permanentTutorSources } : {}),
        },
      ),
    };
  return createStartingFrameKernelFactory(
    basic,
    { ...parsed, schemaVersion: "SourceBoundTurnAccessModel@11" },
    rules,
    onCompilerSpend,
    true,
    true,
    true,
    components,
  );
}
type PhysicalSupportOptions = PhysicalRecoveryOptions & { event: unknown };
/** Count operations supply effect grammar, while this layer supplies exact
 * physical payment choices. A spent copy never remains a required component. */
export function createBoundPhysicalSupportExecutor(
  rawBasic: Basic,
  options: PhysicalSupportOptions,
) {
  return createPhysicalSupportExecutor(rawBasic, options, false);
}
export function createBoundComponentPhysicalSupportExecutor(
  rawBasic: Basic,
  options: PhysicalSupportOptions,
) {
  return createPhysicalSupportExecutor(rawBasic, options, true);
}
function createPhysicalSupportExecutor(
  rawBasic: Basic,
  options: PhysicalSupportOptions,
  componentBodies: boolean,
) {
  if (
    options.additionalTutorPolicy !== undefined &&
    (!componentBodies || options.additionalTutorPolicy !== BOUND_ADDITIONAL_TUTOR_POLICY.version)
  )
    throw Error("Unknown extended response lifecycle");
  const selectedPolicy = options.equipmentProtectionPolicy
    ? PHYSICAL_COMPONENT_EQUIPMENT_SUPPORT_POLICY
    : options.additionalTutorPolicy
      ? PHYSICAL_COMPONENT_ADDITIONAL_SUPPORT_POLICY
      : componentBodies
        ? PHYSICAL_COMPONENT_SUPPORT_POLICY
        : PHYSICAL_SUPPORT_POLICY;
  const basic = structuredClone(rawBasic),
    declaration = supportDeclarationSchema.parse(options.declaration),
    event = sourceBoundSupportInputSchema.shape.events.element.parse(options.event);
  if (declaration.scenario.kind === "recover")
    throw new Error("Physical response executor requires counter or protection");
  if (event.eventId !== declaration.eventId)
    throw new Error("Physical response event binding mismatch");
  const scenario = declaration.scenario,
    population = structuredClone(options.population),
    byPhysical = new Map(population.map((card) => [card.physicalId, card.oracleId]));
  if (
    byPhysical.size !== population.length ||
    event.slots.some(
      (slot) =>
        slot.physicalIds.some((id) => !byPhysical.has(id)) ||
        slot.physicalIds.includes(declaration.sourcePhysicalId),
    )
  )
    throw new Error("Physical response has invalid or overlapping component identities");
  const sourceId = byPhysical.get(declaration.sourcePhysicalId),
    fact = basic.cardFacts.find((fact) => fact.oracleId === sourceId),
    profile = basic.intrinsicCapabilities.cards.find((card) => card.oracleId === sourceId),
    binding = profile?.abilities.find(
      (binding) => binding.definitionId === declaration.definitionId,
    );
  if (!fact || !profile || !binding) throw new Error("Unbound physical response source");
  const ability = profile.profile.abilities[Number(binding.pointer.split("/")[2])],
    face = fact.faces.find((face) => face.faceIndex === ability.origin.faceIndex);
  if (!face || !["spell", "activated"].includes(ability.kind) || fact.faces.length !== 1)
    throw new Error("Physical response source requires one spell or activated face");
  if (
    profile.profile.abilities.some(
      (other) =>
        other !== ability &&
        !(
          other.kind === "static" &&
          "instructions" in other &&
          other.instructions.every(
            (instruction) =>
              "operation" in instruction &&
              ["keyword", "alternative-cost"].includes(instruction.operation),
          )
        ),
    )
  )
    throw new Error("Physical response source has additional unresolved obligations");
  const operation: Parameters<typeof executeBoundSupportUseV3>[3] =
    scenario.kind === "counter"
      ? {
          kind: "counter",
          threat: basic.cardFacts.find((fact) => fact.oracleId === scenario.threatOracleId)!,
        }
      : {
          kind: "protect",
          targetOracleId: byPhysical.get(scenario.targetPhysicalId)!,
          threatRemoval: scenario.threatRemoval,
          threatIsTargeted: scenario.threatIsTargeted,
        };
  if (
    (operation.kind === "counter" && !operation.threat) ||
    (operation.kind === "protect" &&
      (!operation.targetOracleId ||
        scenario.kind !== "protect" ||
        !event.slots.some(
          (slot) =>
            slot.zone === "battlefield" && slot.physicalIds.includes(scenario.targetPhysicalId),
        )))
  )
    throw new Error("Physical response has an unbound threat or target");
  const ref = {
      oracleId: fact.oracleId,
      definitionId: declaration.definitionId,
      ...(declaration.alternativeDefinitionId
        ? { alternativeDefinitionId: declaration.alternativeDefinitionId }
        : {}),
    },
    resolved = resolveAndVerifyPinnedRules(options.reference, options.reader);
  for (const rule of selectedPolicy.rules)
    if (!resolved.allowedRuleSet.has(rule))
      throw new Error("Physical response rule basis is incomplete: " + rule);
  const mana = createBoundManaExecutor({
    ...options,
    basic,
    sourcePolicy: "BoundManaSourcePolicy@3",
  });
  const equipment = options.equipmentProtectionPolicy
    ? createBoundEquipmentProtectionExecutor(basic, options.equipmentProtectionSources ?? [], {
        ...options,
        sourceRuntime: "SourceEquipmentProtectionRuntime@1",
        companionSources: options.equipmentCompanionSources,
      })
    : null;
  const closedBodies = new Map<string, boolean>();
  function closedBody(oracleId: string, faceIndex: number) {
    const key = oracleId + ":" + faceIndex,
      cached = closedBodies.get(key);
    if (cached !== undefined) return cached;
    let closed = oracleId === sourceId && faceIndex === face!.faceIndex;
    if (!closed) {
      const compiled = mana.compile({ oracleId, faceIndex });
      closed = compiled.supported && compiled.program.sourceKind !== "ritual";
      if (!closed)
        closed = (
          basic.intrinsicCapabilities.cards.find((card) => card.oracleId === oracleId)?.abilities ??
          []
        ).some((binding) => {
          const result = (
            options.permanentTutorPolicy
              ? compileBoundPermanentTutorProgramV2
              : compileBoundPermanentTutorProgram
          )(basic, { oracleId, definitionId: binding.definitionId });
          return result.supported && result.program.faceIndex === faceIndex;
        });
    }
    if (!closed && equipment)
      closed = equipment.programs.some(
        (p) => p.source.oracleId === oracleId && p.source.faceIndex === faceIndex,
      );
    if (!closed && componentBodies)
      closed = compileBoundComponentProgram(basic, { oracleId, faceIndex }).supported;
    if (!closed && options.dynamicTutorPolicy && options.dynamicEntryOracleIds?.includes(oracleId))
      closed = compileBoundDynamicTutorEntryProgram(basic, oracleId).supported;
    if (!closed) closed = declaredDynamicBody(basic, options, oracleId, faceIndex);
    if (!closed && options.attachmentDrawPolicy) {
      const attachment = options.attachmentDrawSources?.find((r) => r.oracleId === oracleId),
        scheduled = options.scheduledDrawSources?.find((r) => r.oracleId === oracleId);
      closed = Boolean(
        (attachment && compileBoundAttachmentDrawProgram(basic, attachment).supported) ||
        (scheduled && compileBoundScheduledDrawProgram(basic, scheduled).supported),
      );
    }
    closedBodies.set(key, closed);
    return closed;
  }
  function counts(state: ManaWindowState): PlanWindowState {
    const result: PlanWindowState = {
      hand: {},
      battlefield: {},
      graveyard: {},
      exile: {},
      command: {},
      tapped: {},
      readyToTap: {},
      mana: { ...state.mana },
      life: state.life,
    };
    for (const zone of ["hand", "battlefield", "graveyard", "exile", "command"] as const)
      for (const id of state[zone]) {
        const oracle = byPhysical.get(id)!;
        result[zone]![oracle] = (result[zone]![oracle] ?? 0) + 1;
      }
    for (const id of state.battlefield) {
      const oracle = byPhysical.get(id)!,
        permanent = state.permanents[id],
        fact = basic.cardFacts.find((fact) => fact.oracleId === oracle)!,
        face = fact.faces.find((face) => face.faceIndex === permanent.faceIndex)!;
      if (permanent.tapped) result.tapped[oracle] = (result.tapped[oracle] ?? 0) + 1;
      else if (
        !face.cardTypes.includes("Creature") ||
        fact.keywords.includes("Haste") ||
        Boolean(
          options.dynamicTutorPolicy &&
          getDynamicTutorCharacteristics(basic, state as DynamicTutorState, id).haste,
        ) ||
        Boolean(
          equipment?.programs.length &&
          equipment.keywordsFor(state as EquipmentProtectionState, id).includes("haste"),
        ) ||
        permanent.controllerSinceTurn < state.turn
      )
        result.readyToTap![oracle] = (result.readyToTap![oracle] ?? 0) + 1;
    }
    return result;
  }
  const probe: PlanWindowState = {
    hand: {},
    battlefield: {},
    graveyard: {},
    exile: {},
    command: {},
    tapped: {},
    readyToTap: {},
    mana: { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 },
    life: 40,
  };
  probe[ability.kind === "activated" ? "battlefield" : "hand"][fact.oracleId] = 1;
  if (componentBodies && ability.kind === "activated") probe.readyToTap![fact.oracleId] = 1;
  const counterProtection =
      options.equipmentProtectionPolicy && operation.kind === "protect"
        ? compileBoundTargetedCounterProtection(basic, ref)
        : null,
    eager = executeBoundSupportUseV3(basic, probe, ref, operation);
  if (eager.unsupported && !counterProtection)
    throw new Error("Unsupported physical response grammar: " + eager.reason);
  const alternateBinding = profile.abilities.find(
      (binding) => binding.definitionId === declaration.alternativeDefinitionId,
    ),
    alternate = alternateBinding
      ? profile.profile.abilities[Number(alternateBinding.pointer.split("/")[2])]
      : undefined,
    handQueries =
      alternate && "queries" in alternate
        ? alternate.queries.filter(
            (query) =>
              query.kind === "objects" &&
              query.location.kind === "zone" &&
              query.location.zone === "hand",
          )
        : [];
  const paymentClasses = new Map(
    population.map((card) => [
      card.physicalId,
      hash({
        commander:
          basic.cardFacts.find((fact) => fact.oracleId === card.oracleId)!.zone === "command",
        eligible: handQueries.map((query) => {
          if (query.kind !== "objects") throw new Error("Invalid response hand selector");
          const matched = matchesAccessHandChoice(
            query.objects,
            basic.cardFacts.find((fact) => fact.oracleId === card.oracleId)!,
            {
              sourceOracleId: fact.oracleId,
              sourcePhysicalId: declaration.sourcePhysicalId,
              targetPhysicalId: card.physicalId,
            },
          );
          if (matched === null)
            throw new Error("Physical response hand selector needs additional state");
          return matched;
        }),
      }),
    ]),
  );
  const populationHash = hash(
      [...population].sort((a, b) => a.physicalId.localeCompare(b.physicalId)),
    ),
    bindingHash = hash({
      ...(equipment ? { equipmentProtectionBindingHash: equipment.bindingHash } : {}),
      ...(options.attachmentDrawPolicy
        ? {
            attachmentDrawPolicy: BOUND_ATTACHMENT_DRAW_POLICY,
            attachmentSources: options.attachmentDrawSources,
            scheduledDrawPolicy: BOUND_SCHEDULED_DRAW_POLICY,
            scheduledSources: options.scheduledDrawSources,
          }
        : {}),
      policy: selectedPolicy,
      declaration,
      event,
      population,
      facts: basic.cardFacts,
      profiles: basic.intrinsicCapabilities.cards,
      rules: resolved.reference,
      ...(options.dynamicTutorPolicy
        ? { dynamicTutorPolicy: BOUND_DYNAMIC_TUTOR_EXECUTION_POLICY }
        : {}),
    });
  const project = (state: PlanWindowState) =>
    ["hand", "battlefield", "graveyard", "exile", "command"].map((zone) =>
      basic.cardFacts.map((fact) => state[zone as "hand"]?.[fact.oracleId] ?? 0),
    );
  function slotsRemain(state: ManaWindowState) {
    const owned = new Map<string, number>();
    function augment(index: number, seen: Set<string>): boolean {
      const slot = event.slots[index];
      for (const id of state[slot.zone]) {
        if (!slot.physicalIds.includes(id) || seen.has(id)) continue;
        seen.add(id);
        const previous = owned.get(id);
        if (previous === undefined || augment(previous, seen)) {
          owned.set(id, index);
          return true;
        }
      }
      return false;
    }
    return event.slots.every((_, index) => augment(index, new Set()));
  }
  return {
    bindingHash,
    paymentClassFor(physicalId: string) {
      const value = paymentClasses.get(physicalId);
      if (!value) throw new Error("Unknown physical response payment-class identity");
      return value;
    },
    execute(initial: ManaWindowState, frame?: ReturnType<typeof createComboStartingFrameExecutor>) {
      mana.validateState(initial);
      if (
        hash([...initial.cards].sort((a, b) => a.physicalId.localeCompare(b.physicalId))) !==
        populationHash
      )
        throw new Error("Physical response population binding mismatch");
      const resolutions: Array<{ state: ManaWindowState; evidenceIds: string[] }> = [],
        transitions: Array<{ state: ManaWindowState; evidenceIds: string[] }> = [],
        body = {
          schemaVersion: options.equipmentProtectionPolicy
            ? ("BoundPhysicalSupportWindow@4" as const)
            : options.additionalTutorPolicy
              ? ("BoundPhysicalSupportWindow@3" as const)
              : componentBodies
                ? ("BoundPhysicalSupportWindow@2" as const)
                : ("BoundPhysicalSupportWindow@1" as const),
          visibility: "internal" as const,
          scope: selectedPolicy.scope,
          policyVersion: selectedPolicy.version,
          bindingHash,
          inputHash: hash({ bindingHash, initial, frameHash: frame?.programHash ?? null }),
        },
        finish = (status: "ready" | "not-ready" | "unsupported", reasonCodes: string[]) => ({
          ...body,
          status,
          reasonCodes,
          resolutions,
          transitions: status === "unsupported" ? [] : transitions,
        });
      if (
        initial.battlefield.some(
          (id) => !closedBody(byPhysical.get(id)!, initial.permanents[id].faceIndex),
        )
      )
        return finish("unsupported", ["unmodeled-battlefield-response-obligation"]);
      if (ability.kind === "spell" && !initial.hand.includes(declaration.sourcePhysicalId))
        return finish("not-ready", ["physical-response-source-not-in-hand"]);
      if (ability.kind === "activated") {
        const permanent = initial.permanents[declaration.sourcePhysicalId];
        if (!permanent || permanent.faceIndex !== face.faceIndex)
          return finish("not-ready", ["physical-response-source-not-on-battlefield"]);
        if (
          "costs" in ability &&
          ability.costs.some((cost) => cost.kind === "tap-source") &&
          (permanent.tapped ||
            (face.cardTypes.includes("Creature") &&
              !fact.keywords.includes("Haste") &&
              !(
                options.dynamicTutorPolicy &&
                getDynamicTutorCharacteristics(
                  basic,
                  initial as DynamicTutorState,
                  declaration.sourcePhysicalId,
                ).haste
              ) &&
              !Boolean(
                equipment?.programs.length &&
                equipment
                  .keywordsFor(initial as EquipmentProtectionState, declaration.sourcePhysicalId)
                  .includes("haste"),
              ) &&
              permanent.controllerSinceTurn >= initial.turn))
        )
          return finish("not-ready", ["physical-response-source-not-ready"]);
      }
      if (scenario.kind === "protect" && !initial.battlefield.includes(scenario.targetPhysicalId))
        return finish("not-ready", ["physical-protection-target-not-on-battlefield"]);
      if (!slotsRemain(initial)) return finish("not-ready", ["initial-physical-component-not-met"]);
      if (
        equipment?.programs.length &&
        scenario.kind === "protect" &&
        "queries" in ability &&
        ability.queries.some(
          (q) =>
            q.kind === "objects" &&
            q.selection === "target" &&
            q.location.kind === "zone" &&
            q.location.zone === "battlefield",
        ) &&
        equipment.inspectProtection(initial as EquipmentProtectionState, {
          targetPhysicalId: scenario.targetPhysicalId,
          threatIsTargeted: true,
          threatController: "you",
        }).protected
      )
        return finish("not-ready", ["controller-target-blocked-by-shroud"]);
      if (frame && frame.startupPaymentHash !== hash(event.manaCosts))
        throw new Error("Physical response startup payment binding mismatch");
      const beforeFrame = frame?.execute(initial);
      if (beforeFrame?.status === "unsupported")
        return finish("unsupported", beforeFrame.reasonCodes);
      if (beforeFrame && beforeFrame.status !== "ready")
        return finish("not-ready", ["initial-source-frame-not-met"]);
      for (const paid of beforeFrame
        ? beforeFrame.transitions.map((row) => row.state)
        : payWindowCosts(counts(initial), event.manaCosts)) {
        const before = { ...structuredClone(initial), mana: paid.mana, life: paid.life };
        if (counterProtection && scenario.kind === "protect") {
          for (const row of executeBoundTargetedCounterProtection(
            basic,
            counterProtection,
            before,
            declaration.sourcePhysicalId,
            scenario.targetPhysicalId,
          )) {
            resolutions.push(row);
            if (!slotsRemain(row.state)) continue;
            if (frame) {
              const remaining = frame.inspect(row.state);
              if (remaining.status === "unsupported")
                return finish("unsupported", remaining.reasonCodes);
              if (remaining.status !== "ready") continue;
            }
            transitions.push(row);
          }
          continue;
        }
        const result = executeBoundSupportUseV3(basic, counts(before), ref, operation);
        if (result.unsupported)
          return finish("unsupported", [
            result.reason ?? "unsupported-physical-response-operation",
          ]);
        for (const row of result.transitions) {
          const consumed = structuredClone(before);
          consumed.mana = row.state.mana;
          consumed.life = row.state.life;
          if (ability.kind === "spell") {
            consumed.hand = consumed.hand.filter((id) => id !== declaration.sourcePhysicalId);
            consumed.graveyard.push(declaration.sourcePhysicalId);
          } else if ("costs" in ability && ability.costs.some((cost) => cost.kind === "tap-source"))
            consumed.permanents[declaration.sourcePhysicalId].tapped = true;
          const expected = counts(consumed),
            pitches = basic.cardFacts.flatMap((fact) =>
              Array.from(
                {
                  length: Math.max(
                    0,
                    (expected.hand[fact.oracleId] ?? 0) - (row.state.hand[fact.oracleId] ?? 0),
                  ),
                },
                () => fact.oracleId,
              ),
            );
          if (pitches.length > 1)
            return finish("unsupported", ["multiple-physical-response-cost-objects-not-modeled"]);
          const choices = pitches.length
            ? consumed.hand.filter((id) => byPhysical.get(id) === pitches[0])
            : [null];
          for (const pitch of choices) {
            const next = structuredClone(consumed);
            if (pitch !== null) {
              next.hand = next.hand.filter((id) => id !== pitch);
              next.exile.push(pitch);
            }
            if (hash(project(counts(next))) !== hash(project(row.state)))
              return finish("unsupported", ["response-operation-has-unmapped-physical-costs"]);
            validatePhysicalAccessState(basic, next);
            resolutions.push({ state: structuredClone(next), evidenceIds: [...row.evidenceIds] });
            if (resolutions.length > selectedPolicy.maximumStates)
              throw new Error("Physical response state budget exceeded; no partial result");
            if (!slotsRemain(next)) continue;
            if (frame) {
              const remaining = frame.inspect(next);
              if (remaining.status === "unsupported")
                return finish("unsupported", remaining.reasonCodes);
              if (remaining.status !== "ready") continue;
            }
            transitions.push({ state: next, evidenceIds: [...row.evidenceIds] });
          }
        }
      }
      return finish(
        transitions.length ? "ready" : "not-ready",
        transitions.length ? [] : ["physical-response-or-remaining-frame-not-met"],
      );
    },
  };
}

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
export function createSourceBoundTurnAccessDynamicTutorKernelFactory(
  basic: Basic & { snapshot: { contentHash: string } },
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
  onCompilerSpend?: () => void,
) {
  return createDynamicTutorKernelFactory(basic, raw, rules, onCompilerSpend, false);
}
function createDynamicTutorKernelFactory(
  basic: Basic & { snapshot: { contentHash: string } },
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
  onCompilerSpend: (() => void) | undefined,
  lazyRanking: boolean,
  chanceDemand = false,
  additionalSources?: Array<{ physicalId: string; definitionId: string }>,
  selectionSources?: Array<{ physicalId: string; definitionId: string }>,
  modalSelection = false,
  scheduledSources?: Array<{ physicalId: string; definitionId: string }>,
  attachmentSources?: Array<{ physicalId: string; definitionId: string }>,
  equipmentProtectionSources?: Array<{ physicalId: string; definitionId: string }>,
  topSelectionSources?: Array<{ physicalId: string; definitionId: string }>,
) {
  const predicateDemand =
    chanceDemand &&
    (raw as { chanceEquivalence?: unknown }).chanceEquivalence === "source-predicate-classes@1";
  const { dynamicTutorPolicy, dynamicTutorSources, permanentTutorPolicy, ...input } =
      sourceBoundDynamicTutorInputSchema.parse(
        predicateDemand ? { ...(raw as object), chanceEquivalence: "oracle-classes@1" } : raw,
      ),
    all = [
      ...input.manaSources,
      ...input.sources,
      ...input.tutorSources,
      ...input.permanentTutorSources,
      ...input.permissionSources,
      ...input.componentSources,
    ];
  unique(
    dynamicTutorSources.map((s) => s.physicalId),
    "dynamic source identities",
  );
  if (rules.dynamicTutorPolicy && rules.dynamicTutorPolicy !== dynamicTutorPolicy)
    throw new Error("Dynamic source and rule policies disagree");
  const refs = dynamicTutorSources.map((ref) => {
      const c = input.state.cards.find((c) => c.physicalId === ref.physicalId);
      if (!c || all.some((s) => s.physicalId === ref.physicalId))
        throw new Error("Unknown or overlapping dynamic source");
      return { ...ref, oracleId: c.oracleId };
    }),
    utility = new Set(
      [...all, ...dynamicTutorSources, ...(additionalSources ?? [])].map((s) => s.physicalId),
    ),
    planner: DynamicPlannerContext = createDynamicTutorPlanner(basic, refs, input.events, utility);
  if (lazyRanking)
    Object.assign(planner, {
      policyEvaluation: chanceDemand ? "sampled-chance-demand@1" : "deferred-observed-ranking@1",
    });
  if (additionalSources) {
    unique(
      additionalSources.map((s) => s.physicalId),
      "additional tutor identities",
    );
    const programs: AdditionalTutorContext["programs"] = new Map();
    for (const ref of additionalSources) {
      const card = input.state.cards.find((c) => c.physicalId === ref.physicalId);
      if (!card || [...all, ...dynamicTutorSources].some((s) => s.physicalId === ref.physicalId))
        throw Error("Unknown or overlapping additional tutor source");
      const c = compileBoundAdditionalCostTutorProgram(basic, {
        oracleId: card.oracleId,
        definitionId: ref.definitionId,
      });
      if (!c.supported) throw Error("Unsupported additional tutor source: " + c.reason);
      programs.set(ref.physicalId, c.program);
    }
    planner.additionalTutors = { programs };
  }
  if (selectionSources) {
    unique(
      selectionSources.map((s) => s.physicalId),
      "selection physical source identities",
    );
    const programs = new Map<string, AnySelectionProgram>(),
      refs: Array<{ oracleId: string; definitionId: string }> = [];
    for (const ref of selectionSources) {
      const card = input.state.cards.find((c) => c.physicalId === ref.physicalId);
      if (
        !card ||
        !input.sources.some(
          (s) => s.physicalId === ref.physicalId && s.definitionId === ref.definitionId,
        ) ||
        [
          ...input.manaSources,
          ...input.tutorSources,
          ...input.permanentTutorSources,
          ...input.componentSources,
          ...input.permissionSources,
          ...dynamicTutorSources,
          ...(additionalSources ?? []),
        ].some((s) => s.physicalId === ref.physicalId)
      )
        throw Error("Unknown or overlapping selection physical source");
      const compiled = (
        modalSelection ? compileBoundSelectionAccessProgramV2 : compileBoundSelectionAccessProgram
      )(basic, { oracleId: card.oracleId, definitionId: ref.definitionId });
      if (!compiled.supported)
        throw Error("Unsupported declared selection source: " + compiled.reason);
      programs.set(ref.physicalId, compiled.program);
      if (!refs.some((r) => r.oracleId === card.oracleId && r.definitionId === ref.definitionId))
        refs.push({ oracleId: card.oracleId, definitionId: ref.definitionId });
    }
    planner.selectionAccess = {
      ...(modalSelection ? { modal: true as const } : {}),
      programs,
      executor: (modalSelection
        ? createBoundSelectionAccessExecutorV2
        : createBoundSelectionAccessExecutor)(basic, refs),
    };
  }
  if (attachmentSources) {
    unique(
      attachmentSources.map((s) => s.physicalId),
      "attachment source identities",
    );
    const programs = new Map<string, BoundAttachmentDrawProgram>(),
      refs: Array<{ oracleId: string; definitionId: string }> = [];
    for (const ref of attachmentSources) {
      const card = input.state.cards.find((c) => c.physicalId === ref.physicalId);
      if (
        !card ||
        [
          ...all,
          ...dynamicTutorSources,
          ...(additionalSources ?? []),
          ...(scheduledSources ?? []),
        ].some((s) => s.physicalId === ref.physicalId)
      )
        throw Error("Unknown or overlapping attachment source");
      const c = compileBoundAttachmentDrawProgram(basic, {
        oracleId: card.oracleId,
        definitionId: ref.definitionId,
      });
      if (!c.supported) throw Error("Unsupported attachment source: " + c.reason);
      programs.set(ref.physicalId, c.program);
      if (!refs.some((r) => r.oracleId === card.oracleId && r.definitionId === ref.definitionId))
        refs.push({ oracleId: card.oracleId, definitionId: ref.definitionId });
    }
    planner.attachmentDraw = { programs, executor: createBoundAttachmentDrawExecutor(basic, refs) };
    rules = {
      ...rules,
      attachmentDrawPolicy: "BoundAttachmentDrawPolicy@1",
      attachmentDrawSources: refs,
    };
  }
  if (equipmentProtectionSources) {
    unique(
      equipmentProtectionSources.map((s) => s.physicalId),
      "equipment protection source identities",
    );
    const programs: NonNullable<DynamicPlannerContext["equipmentProtection"]>["programs"] =
        new Map(),
      refs: Array<{ oracleId: string; definitionId: string }> = [];
    for (const ref of equipmentProtectionSources) {
      const card = input.state.cards.find((c) => c.physicalId === ref.physicalId);
      if (
        !card ||
        [
          ...all,
          ...dynamicTutorSources,
          ...(additionalSources ?? []),
          ...(scheduledSources ?? []),
          ...(attachmentSources ?? []),
        ].some((s) => s.physicalId === ref.physicalId)
      )
        throw Error("Unknown or overlapping equipment protection source");
      const p = compileBoundEquipmentProtectionProgram(
        basic,
        { oracleId: card.oracleId, definitionId: ref.definitionId },
        rules,
      );
      programs.set(ref.physicalId, { ...p, creature: false, haste: false });
      if (!refs.some((r) => r.oracleId === card.oracleId)) refs.push(p.source);
    }
    const companions = [
      ...input.permanentTutorSources,
      ...(scheduledSources ?? []),
      ...(attachmentSources ?? []),
    ].map((r) => ({
      oracleId: input.state.cards.find((c) => c.physicalId === r.physicalId)!.oracleId,
      definitionId: r.definitionId,
    }));
    planner.equipmentProtection = {
      programs,
      executor: createBoundEquipmentProtectionExecutor(basic, refs, {
        ...rules,
        sourceRuntime: "SourceEquipmentProtectionRuntime@1",
        companionSources: companions,
      }),
    };
    rules = {
      ...rules,
      equipmentProtectionPolicy: BOUND_EQUIPMENT_PROTECTION_POLICY.version,
      equipmentProtectionSources: refs,
      equipmentCompanionSources: companions,
    };
  }
  if (scheduledSources) {
    unique(
      scheduledSources.map((s) => s.physicalId),
      "scheduled source identities",
    );
    const programs = new Map<string, BoundScheduledDrawProgram>(),
      refs: Array<{ oracleId: string; definitionId: string }> = [];
    for (const ref of scheduledSources) {
      const card = input.state.cards.find((c) => c.physicalId === ref.physicalId);
      if (
        !card ||
        [...all, ...dynamicTutorSources, ...(additionalSources ?? [])].some(
          (s) => s.physicalId === ref.physicalId,
        )
      )
        throw Error("Unknown or overlapping scheduled source");
      const compiled = compileBoundScheduledDrawProgram(basic, {
        oracleId: card.oracleId,
        definitionId: ref.definitionId,
      });
      if (!compiled.supported)
        throw Error("Unsupported declared scheduled source: " + compiled.reason);
      if (compiled.program.perCardProgram && compiled.program.perCardProgram.chosenCards > 2)
        throw Error("Scheduled choice policy needs a different declared cardinality");
      programs.set(ref.physicalId, compiled.program);
      if (!refs.some((r) => r.oracleId === card.oracleId && r.definitionId === ref.definitionId))
        refs.push({ oracleId: card.oracleId, definitionId: ref.definitionId });
    }
    planner.scheduledDraw = { programs, executor: createBoundScheduledDrawExecutor(basic, refs) };
    rules = {
      ...rules,
      scheduledDrawPolicy: "BoundScheduledDrawPolicy@1",
      scheduledDrawSources: refs,
    };
  }
  if (topSelectionSources) {
    unique(
      topSelectionSources.map((s) => s.physicalId),
      "top selection source identities",
    );
    const programs = new Map<string, BoundTopSelectionProgram>(),
      topRefs: Array<{ oracleId: string; definitionId: string }> = [];
    for (const ref of topSelectionSources) {
      const card = input.state.cards.find((c) => c.physicalId === ref.physicalId);
      if (
        !card ||
        [
          ...all,
          ...dynamicTutorSources,
          ...(additionalSources ?? []),
          ...(selectionSources ?? []),
          ...(scheduledSources ?? []),
          ...(attachmentSources ?? []),
          ...(equipmentProtectionSources ?? []),
        ].some((s) => s.physicalId === ref.physicalId)
      )
        throw Error("Unknown or overlapping top selection source");
      const c = compileBoundTopSelection(basic, {
        oracleId: card.oracleId,
        definitionId: ref.definitionId,
      });
      if (!c.supported) throw Error("Unsupported top selection source: " + c.reason);
      programs.set(ref.physicalId, c.program);
      if (!topRefs.some((r) => r.oracleId === card.oracleId && r.definitionId === ref.definitionId))
        topRefs.push(c.program.source);
    }
    planner.topSelection = { programs, executor: createBoundTopSelectionExecutor(basic, topRefs) };
  }
  if (predicateDemand && (planner.programs.size || planner.additionalTutors?.programs.size))
    throw Error("Dynamic or additional tutor sources require oracle identity classes");
  const normalized = {
    ...input,
    ...(predicateDemand ? { chanceEquivalence: "source-predicate-classes@1" as const } : {}),
  };
  if (!normalized.supportScenarios?.length) delete normalized.supportScenarios;
  return createComponentKernelFactory(
    basic,
    { ...normalized, schemaVersion: "SourceBoundTurnAccessModel@13" },
    {
      ...rules,
      permanentTutorPolicy,
      dynamicTutorPolicy,
      dynamicTutorSources: refs,
      dynamicEntryOracleIds: [...planner.entries.keys()],
    },
    onCompilerSpend,
    true,
    planner,
  );
}
export function createSourceBoundTurnAccessComponentTutorV2KernelFactory(
  basic: Basic & { snapshot: { contentHash: string } },
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
  onCompilerSpend?: () => void,
) {
  const { permanentTutorPolicy, ...input } = sourceBoundComponentTutorV2InputSchema.parse(raw);
  if (rules.permanentTutorPolicy && rules.permanentTutorPolicy !== permanentTutorPolicy)
    throw new Error("Permanent tutor source and rule policy disagree");
  return createComponentKernelFactory(
    basic,
    { ...input, schemaVersion: "SourceBoundTurnAccessModel@13" },
    { ...rules, permanentTutorPolicy },
    onCompilerSpend,
    true,
  );
}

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
export function createSourceBoundTurnAccessRankedDynamicTutorKernelFactory(
  basic: Basic & { snapshot: { contentHash: string } },
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
  onCompilerSpend?: () => void,
) {
  const { policyEvaluation, ...input } = sourceBoundRankedDynamicTutorInputSchema.parse(raw);
  return createDynamicTutorKernelFactory(
    basic,
    { ...input, schemaVersion: "SourceBoundTurnAccessModel@15" },
    rules,
    onCompilerSpend,
    true,
  );
}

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
export function createSourceBoundTurnAccessDemandedDynamicTutorKernelFactory(
  basic: Basic & { snapshot: { contentHash: string } },
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
  onCompilerSpend?: () => void,
) {
  const { policyEvaluation, ...input } = sourceBoundDemandedDynamicTutorInputSchema.parse(raw);
  return createDynamicTutorKernelFactory(
    basic,
    { ...input, schemaVersion: "SourceBoundTurnAccessModel@15" },
    rules,
    onCompilerSpend,
    true,
    true,
  );
}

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
export function createSourceBoundTurnAccessAdditionalTutorKernelFactory(
  basic: Basic & { snapshot: { contentHash: string } },
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
  onCompilerSpend?: () => void,
) {
  const {
    ordinaryTutorPolicy,
    additionalTutorPolicy,
    additionalTutorSources,
    policyEvaluation,
    ...input
  } = sourceBoundAdditionalTutorInputSchema.parse(raw);
  return createDynamicTutorKernelFactory(
    basic,
    { ...input, schemaVersion: "SourceBoundTurnAccessModel@15" },
    rules,
    onCompilerSpend,
    true,
    true,
    additionalTutorSources,
  );
}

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
export function createSourceBoundTurnAccessSelectionKernelFactory(
  basic: Basic & { snapshot: { contentHash: string } },
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
  onCompilerSpend?: () => void,
) {
  const {
    selectionAccessPolicy,
    selectionSources,
    ordinaryTutorPolicy,
    additionalTutorPolicy,
    additionalTutorSources,
    policyEvaluation,
    ...input
  } = sourceBoundSelectionInputSchema.parse(raw);
  return createDynamicTutorKernelFactory(
    basic,
    {
      ...input,
      sources: [...input.sources, ...selectionSources],
      schemaVersion: "SourceBoundTurnAccessModel@15",
    },
    rules,
    onCompilerSpend,
    true,
    true,
    additionalTutorSources,
    selectionSources,
  );
}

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
export function createSourceBoundTurnAccessModalSelectionKernelFactory(
  basic: Basic & { snapshot: { contentHash: string } },
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
  onCompilerSpend?: () => void,
) {
  const {
    selectionAccessPolicy,
    selectionSources,
    ordinaryTutorPolicy,
    additionalTutorPolicy,
    additionalTutorSources,
    policyEvaluation,
    ...input
  } = sourceBoundModalSelectionInputSchema.parse(raw);
  return createDynamicTutorKernelFactory(
    basic,
    {
      ...input,
      sources: [...input.sources, ...selectionSources],
      schemaVersion: "SourceBoundTurnAccessModel@15",
    },
    rules,
    onCompilerSpend,
    true,
    true,
    additionalTutorSources,
    selectionSources,
    true,
  );
}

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
export function createSourceBoundTurnAccessScheduledDrawKernelFactory(
  basic: Basic & { snapshot: { contentHash: string } },
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
  onCompilerSpend?: () => void,
) {
  const {
    scheduledDrawPolicy,
    scheduledSources,
    selectionAccessPolicy,
    selectionSources,
    ordinaryTutorPolicy,
    additionalTutorPolicy,
    additionalTutorSources,
    policyEvaluation,
    ...input
  } = sourceBoundScheduledDrawInputSchema.parse(raw);
  return createDynamicTutorKernelFactory(
    basic,
    {
      ...input,
      sources: [...input.sources, ...selectionSources],
      schemaVersion: "SourceBoundTurnAccessModel@15",
    },
    rules,
    onCompilerSpend,
    true,
    true,
    additionalTutorSources,
    selectionSources,
    true,
    scheduledSources,
  );
}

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
export function createSourceBoundTurnAccessAttachmentDrawKernelFactory(
  basic: Basic & { snapshot: { contentHash: string } },
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
  onCompilerSpend?: () => void,
) {
  const {
    attachmentDrawPolicy,
    attachmentSources,
    scheduledDrawPolicy,
    scheduledSources,
    selectionAccessPolicy,
    selectionSources,
    ordinaryTutorPolicy,
    additionalTutorPolicy,
    additionalTutorSources,
    policyEvaluation,
    ...input
  } = sourceBoundAttachmentDrawInputSchema.parse(raw);
  return createDynamicTutorKernelFactory(
    basic,
    {
      ...input,
      sources: [...input.sources, ...selectionSources],
      schemaVersion: "SourceBoundTurnAccessModel@15",
    },
    rules,
    onCompilerSpend,
    true,
    true,
    additionalTutorSources,
    selectionSources,
    true,
    scheduledSources,
    attachmentSources,
  );
}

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
export function createSourceBoundTurnAccessEquipmentProtectionKernelFactory(
  basic: Basic & { snapshot: { contentHash: string } },
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
  onCompilerSpend?: () => void,
) {
  const {
    equipmentProtectionPolicy,
    equipmentProtectionSources,
    attachmentDrawPolicy,
    attachmentSources,
    scheduledDrawPolicy,
    scheduledSources,
    selectionAccessPolicy,
    selectionSources,
    ordinaryTutorPolicy,
    additionalTutorPolicy,
    additionalTutorSources,
    policyEvaluation,
    ...input
  } = sourceBoundEquipmentProtectionInputSchema.parse(raw);
  return createDynamicTutorKernelFactory(
    basic,
    {
      ...input,
      sources: [...input.sources, ...selectionSources],
      schemaVersion: "SourceBoundTurnAccessModel@15",
    },
    rules,
    onCompilerSpend,
    true,
    true,
    additionalTutorSources,
    selectionSources,
    true,
    scheduledSources,
    attachmentSources,
    equipmentProtectionSources,
  );
}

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
export function createSourceBoundTurnAccessTopSelectionKernelFactory(
  basic: Basic & { snapshot: { contentHash: string } },
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
  onCompilerSpend?: () => void,
) {
  const {
    topSelectionPolicy,
    topSelectionSources,
    equipmentProtectionPolicy,
    equipmentProtectionSources,
    attachmentDrawPolicy,
    attachmentSources,
    scheduledDrawPolicy,
    scheduledSources,
    selectionAccessPolicy,
    selectionSources,
    ordinaryTutorPolicy,
    additionalTutorPolicy,
    additionalTutorSources,
    policyEvaluation,
    ...input
  } = sourceBoundTopSelectionInputSchema.parse(raw);
  return createDynamicTutorKernelFactory(
    basic,
    {
      ...input,
      sources: [...input.sources, ...selectionSources],
      schemaVersion: "SourceBoundTurnAccessModel@15",
    },
    rules,
    onCompilerSpend,
    true,
    true,
    additionalTutorSources,
    selectionSources,
    true,
    scheduledSources,
    attachmentSources,
    equipmentProtectionSources,
    topSelectionSources,
  );
}
