import {
  compileBoundTopSelection,
  createBoundTopSelectionExecutor,
  type BoundTopSelectionProgram,
} from "../top-selection-access";
import {
  createBoundEquipmentProtectionExecutor,
  compileBoundEquipmentProtectionProgram,
  BOUND_EQUIPMENT_PROTECTION_POLICY,
} from "../equipment-protection";
import {
  compileBoundAttachmentDrawProgram,
  createBoundAttachmentDrawExecutor,
  type BoundAttachmentDrawProgram,
} from "../attachment-draw-access";
import {
  compileBoundScheduledDrawProgram,
  createBoundScheduledDrawExecutor,
  type BoundScheduledDrawProgram,
} from "../scheduled-draw-access";
import {
  compileBoundSelectionAccessProgramV2,
  createBoundSelectionAccessExecutorV2,
  type AnySelectionProgram,
} from "../modal-selection-access";
import {
  compileBoundSelectionAccessProgram,
  createBoundSelectionAccessExecutor,
} from "../selection-access";
import { compileBoundAdditionalCostTutorProgram } from "../additional-cost-tutor";
import { createDynamicTutorPlanner } from "../dynamic-tutor";
import { compileBoundComponentProgram } from "../access-window";
import { createBoundManaExecutor } from "../mana-window";
import {
  type Basic,
  type AdditionalTutorContext,
  type DynamicPlannerContext,
  type ComponentContext,
  unique,
  sourceBoundPhysicalRecoveryInputSchema,
  sourceBoundPhysicalSupportInputSchema,
  sourceBoundComponentInputSchema,
  sourceBoundComponentSupportInputSchema,
  sourceBoundComponentTutorV2InputSchema,
  sourceBoundDynamicTutorInputSchema,
  sourceBoundRankedDynamicTutorInputSchema,
  sourceBoundDemandedDynamicTutorInputSchema,
  sourceBoundAdditionalTutorInputSchema,
  sourceBoundSelectionInputSchema,
  sourceBoundModalSelectionInputSchema,
  sourceBoundScheduledDrawInputSchema,
  sourceBoundAttachmentDrawInputSchema,
  sourceBoundEquipmentProtectionInputSchema,
  sourceBoundTopSelectionInputSchema,
} from "./contracts-and-policies";
import {
  createBoundComponentExecutor,
  createBoundComponentExecutorV2,
} from "./physical-support-executor";
import { createStartingFrameKernelFactory } from "./support-and-tutor-factories";

export function createSourceBoundTurnAccessPhysicalRecoveryKernelFactory(
  basic: Basic & { snapshot: { contentHash: string } },
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
  onCompilerSpend?: () => void,
) {
  const parsed = sourceBoundPhysicalRecoveryInputSchema.parse(raw);
  return createStartingFrameKernelFactory(basic, parsed, rules, onCompilerSpend, true, true);
}

export function createSourceBoundTurnAccessPhysicalSupportKernelFactory(
  basic: Basic & { snapshot: { contentHash: string } },
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
  onCompilerSpend?: () => void,
) {
  const parsed = sourceBoundPhysicalSupportInputSchema.parse(raw);
  return createStartingFrameKernelFactory(basic, parsed, rules, onCompilerSpend, true, true, true);
}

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

export function createComponentKernelFactory(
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

export function createSourceBoundTurnAccessDynamicTutorKernelFactory(
  basic: Basic & { snapshot: { contentHash: string } },
  raw: unknown,
  rules: Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">,
  onCompilerSpend?: () => void,
) {
  return createDynamicTutorKernelFactory(basic, raw, rules, onCompilerSpend, false);
}

export function createDynamicTutorKernelFactory(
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
