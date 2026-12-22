import { z } from "zod";
import { buildRoleUseCoverage, roleUseCoverageSchema } from "../kernel/calculation-coverage";
import {
  matchesSelectorOnCard,
  matchesSelectorOnFace,
} from "@/modules/data-foundation/semantics/selector-evaluator";
import type { BasicAnalysisHandoffV9 } from "../../01-basic-analysis/basic-v2";
import {
  ROLE_EFFECTIVENESS_POLICY,
  ROLE_RESOURCE_ACCESS_REFERENCE_POLICY,
  evaluateRoleUnits,
  type RoleChannel,
} from "../../01-basic-analysis/roles/role-effectiveness-policy";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import {
  projectResourceAccessModes,
  projectTopLibraryAccessModes,
} from "../../01-basic-analysis/roles/modes/resource-access-modes";
import { projectDrawHandAccounting } from "../../01-basic-analysis/roles/draw/draw-hand-accounting";
import { computeManaCostMv } from "../../01-basic-analysis/mana-v2";
import {
  ORDERED_LIBRARY_COST_POLICY,
  ROLE_RESOURCE_ACCESS_REFERENCE_V2_POLICY,
} from "../../01-basic-analysis/roles/role-effectiveness-policy";
import { calculatePolicySamplingInterval } from "../kernel/seeded-policy-evaluation";

export const ROLE_AGGREGATION_POLICY = {
  version: "RoleAggregationPolicy@2",
  drawScale: 10.5,
  interactionScale: 9.5,
  protectionScale: 7,
  engineScale: 8,
  tutorRecoveryWeight: 0.65,
} as const;
export const ROLE_AGGREGATION_V3_POLICY = Object.freeze({
  ...ROLE_AGGREGATION_POLICY,
  version: "RoleAggregationPolicy@3",
  resourceReferencePolicy: ROLE_RESOURCE_ACCESS_REFERENCE_POLICY.version,
  resourceScope: "conditional-opportunity-reference",
  expenseOwnership: "one-compatible-selected-draw-or-permission-use",
});
export const ROLE_AGGREGATION_V4_POLICY = Object.freeze({
  ...ROLE_AGGREGATION_V3_POLICY,
  version: "RoleAggregationPolicy@4",
  resourceReferencePolicy: ROLE_RESOURCE_ACCESS_REFERENCE_V2_POLICY.version,
});

/** Initial, uncalibrated consumption policy. Speed and ongoing resources use
 * distinct channels; the legacy early-ramp count is replaced, never added. */
export const ROLE_MANA_CONSUMPTION_POLICY = {
  version: "RoleManaConsumptionPolicy@1",
  sustainedScale: 8,
  burstScale: 5,
  speedSustainedWeight: 0.7,
  speedBurstWeight: 0.3,
} as const;

/** A card's alternative uses share one unit budget within each channel.
 * Conditional payment and variable-output scenarios require downstream state before inclusion.
 */
export function summarizeRoleEffectiveness(
  basic: Pick<BasicAnalysisHandoffV9, "cardFacts" | "roleEffectiveness">,
  options?: { resourceReference: ResourceReferenceEvaluation },
) {
  const units = Object.fromEntries(
    Object.keys(ROLE_EFFECTIVENESS_POLICY.channels).map((channel) => [channel, 0]),
  ) as Record<RoleChannel, number>;
  const facts = new Map(basic.cardFacts.map((fact) => [fact.oracleId, fact]));
  const best = new Map<string, (typeof basic.roleEffectiveness.contributions)[number]>();
  const exclusions: Array<{ oracleId: string; reason: string }> = [];
  const references = new Map(options?.resourceReference.rows.map((row) => [row.useKey, row]));
  if (
    options &&
    (references.size !== options.resourceReference.rows.length ||
      options.resourceReference.rows.some(
        (ref) =>
          ![
            ...basic.roleEffectiveness.resourceAccessModes,
            ...(basic.roleEffectiveness.topLibraryAccessModes ?? []),
          ].some(
            (mode) =>
              mode.oracleId === ref.oracleId &&
              mode.definitionId === ref.definitionId &&
              mode.locator === ref.locator &&
              hash(mode) === ref.modeHash,
          ),
      ))
  )
    throw new Error("Resource reference is not bound to the selected source modes");
  const sharedExpense = (row: (typeof basic.roleEffectiveness.contributions)[number]) =>
    basic.roleEffectiveness.contributions.some(
      (other) =>
        other.channel === "hand-replenishment" &&
        other.baseEffectiveness > 0 &&
        other.oracleId === row.oracleId &&
        other.definitionId === row.definitionId,
    );
  const factor = (row: (typeof basic.roleEffectiveness.contributions)[number]) => {
    if (!options || row.channel !== "resource-access") return 1;
    const ref = references.get(accessUseKey(row));
    if (!ref) throw new Error("Resource contribution lacks a bound reference");
    return (sharedExpense(row) ? ref.sharedExpenseFactor : ref.factor) ?? 0;
  };
  for (const contribution of basic.roleEffectiveness.contributions) {
    const fact = facts.get(contribution.oracleId);
    if (!fact) throw new Error("Role contribution has no card fact");
    if (!["main", "command"].includes(fact.zone)) continue;
    if (
      fact.zone === "command" &&
      basic.roleEffectiveness.roles.some(
        (role) => role.definitionId === contribution.definitionId && role.handDrawMode,
      )
    ) {
      exclusions.push({ oracleId: fact.oracleId, reason: "hand-only-activation-in-command-zone" });
      continue;
    }
    const key = fact.oracleId + ":" + contribution.channel;
    const previous = best.get(key);
    if (
      !previous ||
      contribution.baseEffectiveness * factor(contribution) >
        previous.baseEffectiveness * factor(previous)
    )
      best.set(key, contribution);
  }
  let repeatableDrawUnits = 0;
  let effectiveTutorUnits = 0;
  let resourceNetUnits = 0,
    resourceVelocityUnits = 0,
    resourceEngineUnits = 0;
  const contributions = [...best.values()].map((row) => {
    const copies = facts.get(row.oracleId)!.quantity;
    const referenceFactor = factor(row),
      effectiveUnits = row.baseEffectiveness * copies * referenceFactor;
    if (options && row.channel === "resource-access") {
      const ref = references.get(accessUseKey(row))!;
      if (sharedExpense(row)) resourceNetUnits += effectiveUnits;
      else {
        resourceNetUnits += row.baseEffectiveness * copies * (ref.netFactor ?? 0);
        resourceVelocityUnits += row.baseEffectiveness * copies * (ref.velocityFactor ?? 0);
      }
      resourceEngineUnits += row.baseEffectiveness * copies * (ref.engineFactor ?? 0);
    }
    units[row.channel] += effectiveUnits;
    if (row.channel === "hand-replenishment" && row.factors.repeatable)
      repeatableDrawUnits += effectiveUnits;
    return {
      ...row,
      copies,
      effectiveUnits,
      ...(options && row.channel === "resource-access" ? { referenceFactor } : {}),
    };
  });
  // Compare alternatives after applying their own reachable-target breadth.
  const tutorUnitsByOracle = new Map<
    string,
    {
      oracleId: string;
      definitionId: string;
      locator: string;
      evidenceIds: string[];
      copies: number;
      baseEffectiveness: number;
      breadth: number;
      effectiveUnits: number;
    }
  >();
  for (const row of basic.roleEffectiveness.contributions.filter(
    (row) => row.channel === "tutor",
  )) {
    const fact = facts.get(row.oracleId);
    if (!fact || !["main", "command"].includes(fact.zone)) continue;
    const pool = basic.roleEffectiveness.tutorCoverage.find(
      (pool) =>
        pool.oracleId === row.oracleId &&
        pool.zone === fact.zone &&
        pool.definitionId === row.definitionId &&
        pool.locator === row.locator,
    );
    if (!pool?.complete || pool.breadth === null) continue;
    const units = row.baseEffectiveness * fact.quantity * pool.breadth;
    const previous = tutorUnitsByOracle.get(row.oracleId);
    const identity = row.definitionId + row.locator;
    if (
      !previous ||
      units > previous.effectiveUnits ||
      (units === previous.effectiveUnits && identity < previous.definitionId + previous.locator)
    ) {
      tutorUnitsByOracle.set(row.oracleId, {
        oracleId: row.oracleId,
        definitionId: row.definitionId,
        locator: row.locator,
        evidenceIds: row.evidenceIds,
        copies: fact.quantity,
        baseEffectiveness: row.baseEffectiveness,
        breadth: pool.breadth,
        effectiveUnits: units,
      });
    }
  }
  const effectiveTutorContributions = [...tutorUnitsByOracle.values()].sort((a, b) =>
    a.oracleId.localeCompare(b.oracleId),
  );
  effectiveTutorUnits = effectiveTutorContributions.reduce(
    (sum, row) => sum + row.effectiveUnits,
    0,
  );
  // The same event can protect and counter, or remove and suppress. Credit it once in the total.
  const interactionEvents = new Map<string, number>();
  const interactionChannels: RoleChannel[] = [
    "spot-removal",
    "board-wipe",
    "counterspell",
    "protection",
    "stax",
  ];
  for (const row of contributions.filter((c) => interactionChannels.includes(c.channel))) {
    const key = row.exclusiveGroup ?? row.oracleId + ":" + row.definitionId + ":" + row.locator;
    interactionEvents.set(key, Math.max(interactionEvents.get(key) ?? 0, row.effectiveUnits));
  }
  const permanents = basic.cardFacts.filter(
    (fact) =>
      ["main", "command"].includes(fact.zone) &&
      fact.faces.some((face) =>
        face.cardTypes.some((type) =>
          ["Artifact", "Creature", "Enchantment", "Planeswalker", "Battle", "Land"].includes(type),
        ),
      ),
  );
  const permanentCopies = permanents.reduce((sum, fact) => sum + fact.quantity, 0);
  const wipeExposure = basic.roleEffectiveness.interactionModes
    .filter((mode) => mode.channel === "board-wipe")
    .map((mode) => {
      let potentialMatchedCopies = 0,
        unknownCopies = 0;
      for (const fact of permanents) {
        const results = mode.effects
          .filter(
            (effect) =>
              effect.controllers !== "opponents-only" && effect.zones.includes("battlefield"),
          )
          .map((effect) =>
            matchesSelectorOnCard(effect.selector, fact, {
              sourceOracleId: mode.oracleId,
              zone: "battlefield",
            }),
          );
        if (results.includes(true)) potentialMatchedCopies += fact.quantity;
        else if (results.includes(null)) unknownCopies += fact.quantity;
      }
      return {
        modeId: mode.modeId,
        oracleId: mode.oracleId,
        scope: "printed-card-exposure" as const,
        contributionOwner: "diagnostic-only" as const,
        permanentCopies,
        potentialMatchedCopies,
        unknownCopies,
      };
    });
  const roleCoverage = applyResourceReferenceCoverage(
    buildRoleUseCoverage(basic),
    options?.resourceReference,
  );
  return {
    schemaVersion: "RoleDeckSummary@1" as const,
    visibility: "internal" as const,
    policyVersion:
      options?.resourceReference.schemaVersion === "ResourceAccessReferenceEvaluation@2"
        ? ROLE_AGGREGATION_V4_POLICY.version
        : options
          ? ROLE_AGGREGATION_V3_POLICY.version
          : ROLE_AGGREGATION_POLICY.version,
    units,
    repeatableDrawUnits,
    effectiveTutorUnits,
    effectiveTutorContributions,
    ...(options
      ? {
          resourceConsumption: {
            inputHash: options.resourceReference.inputHash,
            netUnits: resourceNetUnits,
            velocityUnits: resourceVelocityUnits,
            engineUnits: resourceEngineUnits,
            quantifiedUses: options.resourceReference.rows.filter(
              (row) => row.status === "reference-evaluated",
            ).length,
            unquantifiedUses: options.resourceReference.rows.filter(
              (row) => row.status !== "reference-evaluated",
            ).length,
          },
        }
      : {}),
    interactionUnits: [...interactionEvents.values()].reduce((sum, value) => sum + value, 0),
    excludedConditionalModes: basic.roleEffectiveness.conditionalContributions.length,
    variableOutputModels: basic.roleEffectiveness.drawScaling.length,
    unquantified:
      basic.roleEffectiveness.unsupported.length +
      (options?.resourceReference.rows.filter((row) => row.status !== "reference-evaluated")
        .length ?? 0),
    contributions,
    exclusions,
    wipeExposure,
    roleCoverage,
  };
}

export function saturateRoleUnits(units: number, scale: number) {
  return 1 - Math.exp(-units / scale);
}

export type RoleDeckSummary = ReturnType<typeof summarizeRoleEffectiveness>;

function applyResourceReferenceCoverage(
  coverage: z.infer<typeof roleUseCoverageSchema>,
  reference?: ResourceReferenceEvaluation,
) {
  if (!reference) return coverage;
  for (const use of coverage.uses) {
    const row = reference.rows.find(
      (row) =>
        row.oracleId === use.oracleId &&
        row.definitionId === use.definitionId &&
        row.locator === use.locator &&
        row.status !== "reference-evaluated",
    );
    if (row) {
      use.quantified = false;
      use.reasonCodes = [...new Set([...use.reasonCodes, ...row.reasons])].sort();
    }
  }
  coverage.quantifiedUseCount = coverage.uses.filter((use) => use.quantified).length;
  coverage.unquantifiedUseCount = coverage.expectedUseCount - coverage.quantifiedUseCount;
  coverage.quantificationCoverage = coverage.expectedUseCount
    ? coverage.quantifiedUseCount / coverage.expectedUseCount
    : 1;
  return roleUseCoverageSchema.parse(coverage);
}

const roleChannelSchema = z.enum([
  "hand-replenishment",
  "filtering",
  "resource-access",
  "sustained-ramp",
  "burst-ramp",
  "spot-removal",
  "board-wipe",
  "counterspell",
  "protection",
  "tutor",
  "stax",
  "recursion",
]);
const nonnegative = z.number().finite().nonnegative();
export const roleDeckSummarySchema = z
  .strictObject({
    roleCoverage: roleUseCoverageSchema.optional(),
    schemaVersion: z.literal("RoleDeckSummary@1"),
    visibility: z.literal("internal"),
    policyVersion: z.enum([
      "RoleAggregationPolicy@1",
      "RoleAggregationPolicy@2",
      "RoleAggregationPolicy@3",
      "RoleAggregationPolicy@4",
    ]),
    resourceConsumption: z
      .strictObject({
        inputHash: z.string().regex(/^[a-f0-9]{64}$/),
        netUnits: nonnegative,
        velocityUnits: nonnegative,
        engineUnits: nonnegative,
        quantifiedUses: nonnegative.int(),
        unquantifiedUses: nonnegative.int(),
      })
      .optional(),
    units: z.record(roleChannelSchema, nonnegative),
    repeatableDrawUnits: nonnegative,
    effectiveTutorUnits: nonnegative,
    effectiveTutorContributions: z
      .array(
        z.strictObject({
          oracleId: z.string().min(1),
          definitionId: z.string().min(1),
          locator: z.string().min(1),
          evidenceIds: z.array(z.string().min(1)).min(1),
          copies: nonnegative.int().positive(),
          baseEffectiveness: nonnegative,
          breadth: z.number().finite().min(0).max(1),
          effectiveUnits: nonnegative,
        }),
      )
      .optional(),
    interactionUnits: nonnegative,
    excludedConditionalModes: nonnegative.int(),
    variableOutputModels: nonnegative.int(),
    unquantified: nonnegative.int(),
    contributions: z.array(
      z.strictObject({
        oracleId: z.string().min(1),
        definitionId: z.string().min(1),
        locator: z.string().min(1),
        evidenceIds: z.array(z.string().min(1)).min(1),
        channel: roleChannelSchema,
        factors: z.strictObject({
          mana: nonnegative,
          scope: nonnegative,
          quality: nonnegative,
          repeatable: z.boolean(),
          instant: z.boolean(),
        }),
        baseEffectiveness: nonnegative,
        copies: nonnegative.int().positive(),
        effectiveUnits: nonnegative,
        referenceFactor: nonnegative.optional(),
        modeId: z.string().min(1).optional(),
        exclusiveGroup: z.string().min(1).optional(),
        instructionLocators: z.array(z.string().min(1)).optional(),
      }),
    ),
    exclusions: z.array(z.strictObject({ oracleId: z.string().min(1), reason: z.string().min(1) })),
    wipeExposure: z.array(
      z.strictObject({
        modeId: z.string().min(1),
        oracleId: z.string().min(1),
        scope: z.literal("printed-card-exposure"),
        contributionOwner: z.literal("diagnostic-only"),
        permanentCopies: nonnegative.int(),
        potentialMatchedCopies: nonnegative.int(),
        unknownCopies: nonnegative.int(),
      }),
    ),
  })
  .superRefine((summary, context) => {
    if (
      ["RoleAggregationPolicy@3", "RoleAggregationPolicy@4"].includes(summary.policyVersion) !==
        Boolean(summary.resourceConsumption) ||
      (summary.resourceConsumption &&
        (Math.abs(
          summary.resourceConsumption.netUnits +
            summary.resourceConsumption.velocityUnits -
            summary.units["resource-access"],
        ) > 1e-9 ||
          summary.contributions.some(
            (row) =>
              row.channel === "resource-access" &&
              (row.referenceFactor === undefined ||
                Math.abs(
                  row.effectiveUnits - row.baseEffectiveness * row.copies * row.referenceFactor,
                ) > 1e-9),
          )))
    )
      context.addIssue({
        code: "custom",
        message: "Resource reference and ability-bound contribution units disagree",
      });
    if (
      !["RoleAggregationPolicy@2", "RoleAggregationPolicy@3", "RoleAggregationPolicy@4"].includes(
        summary.policyVersion,
      )
    )
      return;
    const rows = summary.effectiveTutorContributions;
    if (
      !rows ||
      new Set(rows.map((row) => row.oracleId)).size !== rows.length ||
      rows.some(
        (row) =>
          Math.abs(row.effectiveUnits - row.copies * row.baseEffectiveness * row.breadth) > 1e-10,
      ) ||
      Math.abs(
        rows.reduce((sum, row) => sum + row.effectiveUnits, 0) - summary.effectiveTutorUnits,
      ) > 1e-10
    ) {
      context.addIssue({
        code: "custom",
        message: "Effective tutor units differ from their ability-bound contribution owners",
      });
    }
  });

/** Experimental structural consumption, separate from resource gain and win probability. */
export const ROLE_FILTERING_CONSUMPTION_POLICY = Object.freeze({
  version: "RoleFilteringConsumptionPolicy@1",
  filteringScale: ROLE_AGGREGATION_POLICY.drawScale,
  responseExponent: 1.55,
  consistencyBudget: "replace-draw-slot-by-maximum",
  resourcePressure: "hand-replenishment-only",
  ownershipObjective: "positive-marginal-consumed-units",
});

const accessNatural = z.number().int().nonnegative().safe();
const orderedLibraryBudgetInputSchema = z.strictObject({
  population: z.array(
    z.strictObject({
      count: accessNatural,
      choices: z.array(
        z.strictObject({ mana: accessNatural, life: accessNatural, land: z.boolean() }),
      ),
    }),
  ),
  manaBudget: accessNatural,
  lifeBudget: accessNatural,
  sourceManaCost: accessNatural,
  maximumUses: accessNatural,
  landPlaysAvailable: accessNatural,
  method: z.enum(["exact", "seeded"]),
  sampleCount: accessNatural.positive(),
  seed: z.string().min(1),
  confidenceLevel: z.number().finite().gt(0).lt(1),
  budget: z.strictObject({ maximumOperations: accessNatural.positive() }),
});

/** Conditional ordered cost model, not a spell-resolution or game-win model.
 * A blocked card stays at the top: it is not skipped to inspect a better card.
 * LifeBudget means spendable life, after reserving the controller's survival. */
export function evaluateOrderedLibraryBudget(raw: unknown) {
  const input = orderedLibraryBudgetInputSchema.parse(raw),
    policyHash = hash(ORDERED_LIBRARY_COST_POLICY);
  const {
    method: _method,
    seed: _seed,
    sampleCount: _samples,
    confidenceLevel: _confidence,
    budget: _budget,
    ...model
  } = input;
  const inputHash = hash(input),
    modelHash = hash({ policyHash, model }),
    seedIdentity = hash({
      modelHash,
      seed: input.seed,
      method: ORDERED_LIBRARY_COST_POLICY.chance,
    });
  const costGroups = new Map<
    string,
    { count: number; choices: Array<{ mana: number; life: number; land: boolean }> }
  >();
  for (const group of input.population) {
    const choices = [...group.choices].sort(
        (a, b) => a.mana - b.mana || a.life - b.life || Number(a.land) - Number(b.land),
      ),
      key = hash(choices);
    const previous = costGroups.get(key);
    costGroups.set(key, { count: group.count + (previous?.count ?? 0), choices });
  }
  const groups = [...costGroups.values()];
  const population = groups.reduce((sum, group) => sum + group.count, 0),
    maximumUses = Math.min(input.maximumUses, population);
  if (population > 100) throw new Error("Ordered library reference population exceeds its domain");
  let operations = 0;
  const spend = () => {
    if (++operations > input.budget.maximumOperations)
      throw new Error("Ordered library reference operation budget exceeded; no partial estimate");
  };
  const factorial = (n: number) => {
    let value = BigInt(1);
    for (let i = 2; i <= n; i++) {
      spend();
      value *= BigInt(i);
    }
    return value;
  };
  const masses = new Map<number, bigint>();
  const add = (uses: number, mass: bigint) =>
    masses.set(uses, (masses.get(uses) ?? BigInt(0)) + mass);
  type State = { remaining: number[]; mana: number; life: number; lands: number; uses: number };
  const initial: State = {
    remaining: groups.map((group) => group.count),
    mana: Math.max(0, input.manaBudget - input.sourceManaCost),
    life: input.lifeBudget,
    lands: input.landPlaysAvailable,
    uses: 0,
  };
  const use = (state: State, groupIndex: number): State | null => {
    for (const choice of groups[groupIndex].choices) {
      spend();
      if (
        choice.mana > state.mana ||
        choice.life > state.life ||
        (choice.land && state.lands === 0)
      )
        continue;
      const remaining = [...state.remaining];
      remaining[groupIndex]--;
      return {
        remaining,
        mana: state.mana - choice.mana,
        life: state.life - choice.life,
        lands: state.lands - Number(choice.land),
        uses: state.uses + 1,
      };
    }
    return null;
  };
  const sourceUnpayable = input.sourceManaCost > input.manaBudget;
  const exact = input.method === "exact" || sourceUnpayable || maximumUses === 0;
  if (
    exact &&
    !sourceUnpayable &&
    maximumUses > 0 &&
    population > ORDERED_LIBRARY_COST_POLICY.exactMaximumPopulation
  )
    throw new Error("Exact ordered reference requires an explicitly small population");
  if (sourceUnpayable || maximumUses === 0) add(0, factorial(population));
  else if (exact) {
    const walk = (state: State, mass: bigint) => {
      spend();
      const left = state.remaining.reduce((sum, n) => sum + n, 0);
      if (!left || state.uses >= maximumUses) {
        add(state.uses, mass * factorial(left));
        return;
      }
      for (const [group, count] of state.remaining.entries())
        if (count) {
          const next = use(state, group),
            weight = mass * BigInt(count);
          if (next) walk(next, weight);
          else add(state.uses, weight * factorial(left - 1));
        }
    };
    walk(initial, BigInt(1));
  } else {
    const range = BigInt(1) << BigInt(64);
    for (let trial = 0; trial < input.sampleCount; trial++) {
      let state = initial,
        counter = 0;
      while (state.uses < maximumUses) {
        spend();
        const left = state.remaining.reduce((sum, n) => sum + n, 0);
        if (!left) break;
        const total = BigInt(left),
          limit = range - (range % total);
        let word: bigint;
        do {
          spend();
          word = BigInt("0x" + hash({ seedIdentity, trial, counter: counter++ }).slice(0, 16));
        } while (word >= limit);
        let rank = Number(word % total),
          group = 0;
        for (; group < groups.length; group++) {
          spend();
          if (rank < state.remaining[group]) break;
          rank -= state.remaining[group];
        }
        const next = use(state, group);
        if (!next) break;
        state = next;
      }
      add(state.uses, BigInt(1));
    }
  }
  const totalMass = [...masses.values()].reduce((sum, value) => sum + value, BigInt(0)),
    expectedMass = exact ? factorial(population) : BigInt(input.sampleCount);
  if (totalMass !== expectedMass)
    throw new Error("Ordered reference trial or permutation mass does not reconcile");
  const numerator = [...masses].reduce((sum, [uses, mass]) => sum + BigInt(uses) * mass, BigInt(0)),
    meanUses = Number(numerator) / Number(totalMass);
  const tailIntervals = exact
    ? []
    : Array.from({ length: maximumUses }, (_, index) => {
        const usesAtLeast = index + 1,
          successes = Number(
            [...masses]
              .filter(([uses]) => uses >= usesAtLeast)
              .reduce((sum, [, mass]) => sum + mass, BigInt(0)),
          );
        const interval = calculatePolicySamplingInterval({
          successes,
          sampleCount: input.sampleCount,
          confidenceLevel: input.confidenceLevel,
          intervalCount: maximumUses,
          intervalMethod: "simultaneous-Chernoff-KL-Bernoulli@1",
        });
        return { usesAtLeast, successes, low: interval.low, high: interval.high };
      });
  return {
    schemaVersion: "OrderedLibraryBudgetReference@1" as const,
    visibility: "internal" as const,
    scope: "ordered-cost-capacity-reference" as const,
    method: exact ? ("exact-permutations" as const) : ("counter-sha256-policy-sampling@1" as const),
    status: sourceUnpayable ? ("source-unpayable-in-reference" as const) : ("evaluated" as const),
    inputHash,
    modelHash,
    policyHash,
    seedIdentity,
    population,
    maximumUses,
    completedSamples: exact ? 0 : input.sampleCount,
    confidenceLevel: exact ? null : input.confidenceLevel,
    meanUses,
    meanInterval: exact
      ? { low: meanUses, high: meanUses }
      : {
          low: tailIntervals.reduce((sum, row) => sum + row.low, 0),
          high: tailIntervals.reduce((sum, row) => sum + row.high, 0),
        },
    totalMass: totalMass.toString(),
    numerator: numerator.toString(),
    distribution: [...masses]
      .sort(([a], [b]) => a - b)
      .map(([uses, mass]) => ({ uses, mass: mass.toString() })),
    tailIntervals,
    modelSimplificationGap: "not-quantified" as const,
    optimizationGap: "not-quantified" as const,
    statistics: { operations },
  };
}
const finiteAccessBudgetSchema = z.strictObject({
  population: z.array(
    z.strictObject({ count: accessNatural, cost: accessNatural.nullable(), limited: z.boolean() }),
  ),
  revealedCards: accessNatural,
  maximumUses: accessNatural,
  manaBudget: accessNatural,
  sourceManaCost: accessNatural,
  limitedUsesAvailable: accessNatural,
  budget: z.strictObject({
    maximumStates: accessNatural.positive(),
    maximumOperations: accessNatural.positive(),
  }),
});
/** Exact integer subset masses for a declared cost/capacity reference. Costs are
 * mana equivalents; no target legality, spell resolution, trigger occurrence or
 * real-game access probability is inferred. Null cost means explicitly ineligible
 * in this reference, never an unrecognized cost silently treated as free. */
export function evaluateFiniteAccessBudget(raw: unknown) {
  const input = finiteAccessBudgetSchema.parse(raw),
    population = input.population.reduce((sum, row) => sum + row.count, 0);
  if (!Number.isSafeInteger(population) || population > 100)
    throw new Error("Reference population exceeds the declared finite domain");
  const requestedDraws = Math.min(population, input.revealedCards),
    maximumUses = Math.min(requestedDraws, input.maximumUses);
  const result = (
    status: "evaluated" | "source-unpayable-in-reference",
    draws: number,
    rows: Array<{ uses: number; mass: bigint }>,
    operations: number,
    peakStates: number,
  ) => {
    const totalMass = rows.reduce((sum, row) => sum + row.mass, BigInt(0)),
      numerator = rows.reduce((sum, row) => sum + BigInt(row.uses) * row.mass, BigInt(0));
    return {
      schemaVersion: "FiniteAccessBudgetExpectation@1" as const,
      visibility: "internal" as const,
      scope: "finite-cost-capacity-reference" as const,
      arithmetic: "exact-integer-subset-masses-and-numeric-expectation" as const,
      status,
      population,
      referenceDraws: draws,
      meanUses: Number(numerator) / Number(totalMass),
      numerator: numerator.toString(),
      totalMass: totalMass.toString(),
      distribution: rows.map((row) => ({ uses: row.uses, mass: row.mass.toString() })),
      statistics: { operations, peakStates },
    };
  };
  if (input.sourceManaCost > input.manaBudget)
    return result("source-unpayable-in-reference", 0, [{ uses: 0, mass: BigInt(1) }], 0, 1);
  const buckets = new Map<string, { count: number; cost: number | null; limited: boolean }>();
  for (const row of input.population)
    if (row.count) {
      const key = JSON.stringify([row.cost, row.limited]),
        previous = buckets.get(key);
      buckets.set(key, { ...row, count: row.count + (previous?.count ?? 0) });
    }
  const groups = [...buckets.values()].sort(
    (a, b) => (a.cost ?? Infinity) - (b.cost ?? Infinity) || Number(a.limited) - Number(b.limited),
  );
  type State = { drawn: number; uses: number; mana: number; limited: number; mass: bigint };
  const key = (row: Omit<State, "mass">) =>
    JSON.stringify([row.drawn, row.uses, row.mana, row.limited]);
  let operations = 0,
    peakStates = 1,
    remainingPopulation = population;
  const spend = () => {
    if (++operations > input.budget.maximumOperations)
      throw new Error("Reference access operation budget exceeded; no partial expectation");
  };
  const combinations = new Map<string, bigint>();
  function choose(n: number, k: number) {
    k = Math.min(k, n - k);
    const id = n + ":" + k,
      previous = combinations.get(id);
    if (previous !== undefined) return previous;
    let value = BigInt(1);
    for (let index = 1; index <= k; index++) {
      spend();
      value = (value * BigInt(n - k + index)) / BigInt(index);
    }
    combinations.set(id, value);
    return value;
  }
  let states = new Map<string, State>([
    [
      "initial",
      {
        drawn: 0,
        uses: 0,
        mana: input.manaBudget - input.sourceManaCost,
        limited: 0,
        mass: BigInt(1),
      },
    ],
  ]);
  for (const group of groups) {
    remainingPopulation -= group.count;
    const next = new Map<string, State>();
    for (const state of states.values()) {
      spend();
      const low = Math.max(0, requestedDraws - state.drawn - remainingPopulation),
        high = Math.min(group.count, requestedDraws - state.drawn);
      for (let drawn = low; drawn <= high; drawn++) {
        spend();
        const available = Math.min(
          drawn,
          maximumUses - state.uses,
          group.limited ? input.limitedUsesAvailable - state.limited : maximumUses,
        );
        const uses =
          group.cost === null
            ? 0
            : Math.min(
                available,
                group.cost === 0 ? available : Math.floor(state.mana / group.cost),
              );
        const row = {
            drawn: state.drawn + drawn,
            uses: state.uses + uses,
            mana: state.mana - uses * (group.cost ?? 0),
            limited: state.limited + (group.limited ? uses : 0),
          },
          id = key(row),
          previous = next.get(id);
        next.set(id, {
          ...row,
          mass: state.mass * choose(group.count, drawn) + (previous?.mass ?? BigInt(0)),
        });
        if (next.size > input.budget.maximumStates)
          throw new Error("Reference access state budget exceeded; no partial expectation");
      }
    }
    peakStates = Math.max(peakStates, next.size);
    states = next;
  }
  const distribution = new Map<number, bigint>();
  for (const row of states.values())
    distribution.set(row.uses, row.mass + (distribution.get(row.uses) ?? BigInt(0)));
  const rows = [...distribution].sort(([a], [b]) => a - b).map(([uses, mass]) => ({ uses, mass }));
  if (rows.reduce((sum, row) => sum + row.mass, BigInt(0)) !== choose(population, requestedDraws))
    throw new Error("Reference subset mass did not reconcile");
  return result("evaluated", requestedDraws, rows, operations, peakStates);
}

const accessReferenceOptionsSchema = z.strictObject({
  referenceTurn: accessNatural.positive().max(30).optional(),
  referencePlayers: accessNatural.min(2).max(8).optional(),
});
type AccessBasic = Pick<
  BasicAnalysisHandoffV9,
  "cardFacts" | "intrinsicCapabilities" | "roleEffectiveness"
>;
const accessUseKey = (row: {
  oracleId: string;
  definitionId: string;
  locator: string;
  modeId?: string;
}) => hash([row.oracleId, row.definitionId, row.locator, "resource-access", row.modeId ?? null]);

/** A versioned, colour-relaxed cost reference, conditional on one declared
 * ability firing. It does not estimate trigger frequency, legal game targets,
 * successful resolution, or the chance of assembling the source. D-14 owns
 * actual shared-turn execution. Unknown prerequisites remain explicit. */
export function evaluateResourceAccessReference(basic: AccessBasic, rawOptions: unknown = {}) {
  const options = accessReferenceOptionsSchema.parse(rawOptions),
    policy = ROLE_RESOURCE_ACCESS_REFERENCE_POLICY;
  const referenceTurn = options.referenceTurn ?? policy.referenceTurn,
    referencePlayers = options.referencePlayers ?? policy.referencePlayers;
  const modes = projectResourceAccessModes(basic);
  if (hash(modes) !== hash(basic.roleEffectiveness.resourceAccessModes))
    throw new Error("Resource role reference has stale source mode bindings");
  const assumptions = [
    "Conditional on one printed ability firing; trigger frequency and successful spell resolution are not inferred.",
    "Printed mana equivalents relax colours; X is zero and target legality and additional target costs are not resolved.",
    "Opponent pools and player count are declared reference inputs, not observations of a real game.",
    "The reference window is a policy input, not a forecast of available mana or a game win probability.",
    "Mana production from accessed spells and repeated entry events are not simulated; a physical card uses the declared cheapest-face policy.",
    "Unresolved mandatory target costs retain explicit reference bounds; numeric credit uses only the modeled lower bound.",
  ];
  const inputHash = hash({
    policy,
    referenceTurn,
    referencePlayers,
    cardFacts: basic.cardFacts,
    intrinsicCapabilities: basic.intrinsicCapabilities,
    resourceAccessModes: modes,
    contributions: basic.roleEffectiveness.contributions.filter(
      (row) => row.channel === "resource-access",
    ),
  });
  const rows = basic.roleEffectiveness.contributions
    .filter((row) => row.channel === "resource-access")
    .map((row) => {
      const mode = modes.find(
        (mode) =>
          mode.oracleId === row.oracleId &&
          mode.definitionId === row.definitionId &&
          mode.locator === row.locator,
      );
      const fact = basic.cardFacts.find((card) => card.oracleId === row.oracleId)!;
      if (!fact) throw new Error("Resource role lacks its source fact");
      const common = {
        useKey: accessUseKey(row),
        oracleId: row.oracleId,
        definitionId: row.definitionId,
        locator: row.locator,
        modeHash: mode ? hash(mode) : null,
        sourceRegion: fact.zone,
        referenceTurn,
        referencePlayers,
        evidenceIds: row.evidenceIds,
        handReplenishmentUnits: 0 as const,
        intrinsicBaseEffectiveness: row.baseEffectiveness,
      };
      const unknown = (reason: string) => ({
        ...common,
        status: "unquantified" as const,
        reasons: [reason],
        totalUnits: null,
        netUnits: null,
        velocityUnits: null,
        engineUnits: null,
        factor: null,
        netFactor: null,
        velocityFactor: null,
        engineFactor: null,
        reference: null,
        referenceBounds: null,
        sharedExpenseFactor: null,
      });
      if (!mode) return unknown("missing-bound-permission-mode");
      const card = basic.intrinsicCapabilities.cards.find(
        (card) => card.oracleId === row.oracleId,
      )!;
      const match = /^\/abilities\/(\d+)\/instructions\/(\d+)$/.exec(mode.locator);
      if (!card || !match) throw new Error("Resource role lacks its bound ability");
      const ability = card.profile.abilities[Number(match[1])],
        face = fact.faces.find((face) => face.faceIndex === mode.faceIndex)!;
      if (!ability || !("instructions" in ability) || !face)
        throw new Error("Resource role lacks its bound instruction");
      if (mode.sourceZones.some((zone) => zone !== "exile"))
        return unknown("nonexile-permission-needs-separate-top-or-recursion-model");
      if (mode.castingPayment === "unresolved" || mode.timingPermission === "unresolved")
        return unknown("unresolved-permission-payment-or-timing");
      const producers = mode.sourceLocators.map(
        (locator) => ability.instructions[Number(locator.split("/").at(-1))],
      );
      if (producers.length !== 1 || !producers[0] || !("statement" in producers[0]))
        return unknown("unbound-library-producer");
      const producer = producers[0];
      const producerQueries =
        "queries" in ability && "queryKeys" in producer
          ? ability.queries.filter(
              (query) =>
                producer.queryKeys.includes(query.queryKey) &&
                query.kind === "objects" &&
                query.location.kind === "zone" &&
                query.location.zone === "library",
            )
          : [];
      if (producerQueries.length !== 1) return unknown("ambiguous-source-library");
      if (producerQueries[0].kind !== "objects") return unknown("ambiguous-source-library");
      const perspective = producerQueries[0].perspective;
      if (!["you", "each-player", "each-opponent"].includes(perspective))
        return unknown("unmodeled-source-library-controller");
      const perPlayer = mode.cardinalityStatus === "per-player-upper-bound";
      const untilNonland =
        perPlayer && /\buntil\b[^.]*\bnonland card\b/i.test(producers[0].statement);
      if (
        perPlayer &&
        (!untilNonland ||
          mode.perPlayerMaximum !== 1 ||
          mode.castingPayment !== "without-mana-cost")
      )
        return unknown("per-player-pools-need-joint-reference");
      if (
        !perPlayer &&
        (mode.nominalCardsExiled === null ||
          mode.nominalAccessibleCards === null ||
          perspective !== "you")
      )
        return unknown("unquantified-physical-source-capacity");
      const accounting = projectDrawHandAccounting(fact, card, Number(match[1]), Number(match[2]));
      if (accounting.handAccountingReasons.length)
        return unknown("unquantified-source-hand-expense");
      const expenses = accounting.handExpenseRefs.filter((expense) => !expense.usesSourceCard);
      if (expenses.some((expense) => expense.cards === null))
        return unknown("unquantified-source-hand-expense");
      const handExpense = expenses.reduce((sum, expense) => sum + expense.cards!, 0);
      if (handExpense > policy.referenceOtherHandCards)
        return unknown("source-hand-fuel-exceeds-reference");
      const costs = "costs" in ability ? ability.costs : [];
      if (
        costs.some(
          (cost) =>
            ![
              "mana",
              "tap-source",
              "pay-life",
              "discard",
              "sacrifice",
              "sacrifice-source",
            ].includes(cost.kind),
        )
      )
        return unknown("unmodeled-source-payment");
      // Source-only sacrifice is finite. Sacrificing another object needs a state.
      for (const cost of costs)
        if (cost.kind === "sacrifice") {
          const query =
            "queries" in ability && "queryKey" in cost
              ? ability.queries.find((query) => query.queryKey === cost.queryKey)
              : null;
          if (!query || query.kind !== "objects" || query.selection !== "source")
            return unknown("source-payment-needs-other-permanent");
        }
      const activatedMana = costs.reduce(
        (sum, cost) =>
          sum +
          (cost.kind === "mana"
            ? cost.generic + Object.values(cost.pips).reduce((n, pips) => n + pips, 0)
            : 0),
        0,
      );
      const entry =
        ability.kind === "triggered" &&
        "events" in ability &&
        ability.events.some((event) => /\benters?\b/i.test(event.statement));
      const handOnly =
        ability.functionScope.kind === "zones" &&
        ability.functionScope.zones.every((zone) => zone === "hand");
      const consumesSource =
        ability.kind === "spell" ||
        costs.some((cost) => ["sacrifice", "sacrifice-source"].includes(cost.kind)) ||
        accounting.handExpenseRefs.some((expense) => expense.usesSourceCard);
      if (!handOnly && !face.cardTypes.includes("Land") && !face.manaCost)
        return unknown("source-deployment-cost-unavailable");
      const deployment = handOnly ? 0 : computeManaCostMv(face.manaCost);
      const sourceManaCost = deployment + activatedMana;
      const additionalLife = costs
        .filter((cost) => cost.kind === "pay-life")
        .reduce((sum, cost) => {
          const quantity =
            "quantities" in ability && "amount" in cost
              ? ability.quantities.find((q) => q.quantityKey === cost.amount)
              : null;
          return sum + (quantity?.kind === "constant" ? quantity.value : Infinity);
        }, 0);
      if (additionalLife >= policy.referenceLife)
        return unknown("source-life-payment-outside-reference");
      const text = face.abilityLines
        .filter((line) => ability.origin.lineIndexes.includes(line.lineIndex))
        .map((line) => line.text)
        .join(" ");
      const deadline = /\b(?:this turn|until (?:the )?end of (?:the )?turn)\b/i.test(text)
        ? "current-turn"
        : /\buntil (?:the )?end of your next turn\b/i.test(text)
          ? "next-turn"
          : /\bfor as long as\b[^.]*\bexil/i.test(text)
            ? "persistent"
            : mode.timingPermission === "resolution-step"
              ? "resolution"
              : null;
      if (!deadline) return unknown("unquantified-permission-deadline");
      if (
        costs.some((cost) => cost.kind === "tap-source") &&
        face.cardTypes.includes("Creature") &&
        !handOnly &&
        !fact.keywords.includes("Haste")
      )
        return unknown("creature-tap-source-needs-prior-turn-setup");
      const selectors =
        "queries" in ability
          ? mode.selectorRefs.map((locator) => ability.queries[Number(locator.split("/").at(-1))])
          : [];
      if (
        perPlayer &&
        selectors.some(
          (query) =>
            query?.kind !== "objects" ||
            query.objects.anyOf.some((branch) =>
              branch.allOf.some(
                (predicate) =>
                  !(
                    (predicate.kind === "object-kind" &&
                      ["card", "spell"].includes(predicate.value)) ||
                    predicate.kind === "any-object" ||
                    (predicate.kind === "card-type" &&
                      predicate.operator === "is-not" &&
                      predicate.value === "Land")
                  ),
              ),
            ),
        )
      )
        return unknown("per-player-target-restrictions-need-joint-reference");
      const population: Array<{ count: number; cost: number | null; limited: boolean }> = [];
      const upperPopulation: typeof population = [],
        omittedTargetOracleIds = new Set<string>();
      let unresolvedSelector = false,
        unresolvedTargetCost = false;
      for (const target of basic.cardFacts.filter((card) => card.zone === "main")) {
        const count = target.quantity - (target.oracleId === fact.oracleId ? 1 : 0);
        if (count <= 0) continue;
        if (untilNonland && target.faces[0].cardTypes.includes("Land")) continue;
        const faces = ["modal_dfc", "split", "adventure"].includes(target.layout)
          ? target.faces
          : target.faces.slice(0, 1);
        const choices = faces
          .flatMap((face, index) => {
            if (
              target.layout === "split" &&
              index > 0 &&
              /\bAftermath\b/i.test(face.oracleText ?? "")
            )
              return [];
            const land = face.cardTypes.includes("Land");
            if (land && (!mode.allowsLandPlay || mode.timingPermission === "resolution-step"))
              return [];
            const eligibility = selectors.map((query) =>
              query?.kind === "objects"
                ? matchesSelectorOnFace(query.objects, face, target.oracleId, {
                    sourceOracleId: fact.oracleId,
                    zone: "stack",
                    layout: target.layout,
                    keywords: target.keywords,
                    manaValue: computeManaCostMv(face.manaCost),
                  })
                : null,
            );
            if (eligibility.includes(null)) unresolvedSelector = true;
            if (!eligibility.includes(true)) return [];
            if (!land && !face.manaCost && mode.castingPayment !== "without-mana-cost") return [];
            const unresolvedCost =
              !land && /\badditional cost to cast\b/i.test(face.oracleText ?? "");
            if (unresolvedCost) {
              unresolvedTargetCost = true;
              omittedTargetOracleIds.add(target.oracleId);
            }
            return [
              {
                cost:
                  land || mode.castingPayment === "without-mana-cost"
                    ? 0
                    : computeManaCostMv(face.manaCost),
                limited: land,
                unresolvedCost,
              },
            ];
          })
          .sort((a, b) => a.cost - b.cost || Number(a.limited) - Number(b.limited));
        const lower = choices.find((choice) => !choice.unresolvedCost),
          upper = choices[0];
        population.push({ count, cost: lower?.cost ?? null, limited: lower?.limited ?? false });
        upperPopulation.push({
          count,
          cost: upper?.cost ?? null,
          limited: upper?.limited ?? false,
        });
      }
      if (unresolvedSelector) return unknown("target-selector-needs-runtime-state");
      if (unresolvedTargetCost && perPlayer)
        return unknown("per-player-additional-target-costs-need-joint-reference");
      let reference: ReturnType<typeof evaluateFiniteAccessBudget>;
      let upperReference: ReturnType<typeof evaluateFiniteAccessBudget> | null = null;
      if (perPlayer) {
        const own =
          perspective === "each-player" && population.some((row) => row.cost !== null) ? 1 : 0;
        const uses = own + referencePlayers - 1;
        reference = evaluateFiniteAccessBudget({
          population: [{ count: uses, cost: 0, limited: false }],
          revealedCards: uses,
          maximumUses: uses,
          manaBudget: referenceTurn,
          sourceManaCost,
          limitedUsesAvailable: 0,
          budget: policy.dpBudget,
        });
      } else {
        const evaluate = (manaBudget: number, sourceCost: number, upper = false) =>
          evaluateFiniteAccessBudget({
            population: upper ? upperPopulation : population,
            revealedCards: mode.nominalCardsExiled!,
            maximumUses: mode.nominalAccessibleCards!,
            manaBudget,
            sourceManaCost: sourceCost,
            limitedUsesAvailable: 1,
            budget: policy.dpBudget,
          });
        reference = evaluate(referenceTurn, sourceManaCost);
        if (unresolvedTargetCost) upperReference = evaluate(referenceTurn, sourceManaCost, true);
        if (deadline === "next-turn" && sourceManaCost <= referenceTurn) {
          const later = evaluate(referenceTurn + 1, 0);
          if (later.meanUses * policy.laterWindowUtility > reference.meanUses) {
            reference = later;
            if (unresolvedTargetCost) upperReference = evaluate(referenceTurn + 1, 0, true);
          }
        }
      }
      const utility =
        deadline === "persistent"
          ? policy.persistentAccessUtility
          : deadline === "next-turn"
            ? policy.laterWindowUtility
            : 1;
      const unitBase = evaluateRoleUnits("resource-access", {
        ...row.factors,
        mana: sourceManaCost,
        quality: 1,
        scope: 1,
        repeatable: false,
      });
      const weighted = (shared: boolean) =>
        reference.distribution.reduce(
          (sum, outcome) => {
            const n = Math.max(0, outcome.uses - (shared ? 0 : handExpense));
            const replacement = consumesSource && !shared ? Math.min(1, n) : 0;
            const velocity = replacement * policy.baseRolePolicy.quality.replacementDraw;
            const net =
              consumesSource && !shared
                ? Math.max(0, n - 1) * policy.baseRolePolicy.quality.netDraw
                : entry
                  ? Math.min(1, n) * policy.baseRolePolicy.quality.singleEtbDraw +
                    Math.max(0, n - 1) * policy.baseRolePolicy.quality.netDraw
                  : n * policy.baseRolePolicy.quality.netDraw;
            const mass = Number(outcome.mass) / Number(reference.totalMass);
            return { net: sum.net + mass * net, velocity: sum.velocity + mass * velocity };
          },
          { net: 0, velocity: 0 },
        );
      const normal = weighted(false),
        shared = weighted(true),
        cap = policy.baseRolePolicy.maximumUnits;
      const scale = Math.min(
        unitBase * utility,
        cap / Math.max(normal.net + normal.velocity, Number.EPSILON),
      );
      const totalUnits = (normal.net + normal.velocity) * scale,
        netUnits = normal.net * scale,
        velocityUnits = normal.velocity * scale;
      // No event frequency, repeat deployment, extra fuel, or reentry is assumed.
      const engineUnits =
        !consumesSource && !entry && row.factors.repeatable && handExpense === 0 ? totalUnits : 0;
      const divisor = row.baseEffectiveness || 1;
      return {
        ...common,
        status: unresolvedTargetCost
          ? ("partial-reference" as const)
          : ("reference-evaluated" as const),
        reasons: [
          "conditional-opportunities-not-realized-gain",
          ...(unresolvedTargetCost
            ? [
                "target-additional-costs-need-state",
                "numeric-credit-uses-explicit-lower-reference-bound",
              ]
            : []),
          ...mode.runtimePrerequisites,
        ],
        totalUnits,
        netUnits,
        velocityUnits,
        engineUnits,
        factor: totalUnits / divisor,
        netFactor: netUnits / divisor,
        velocityFactor: velocityUnits / divisor,
        engineFactor: engineUnits / divisor,
        sharedExpenseFactor:
          Math.min(cap, unitBase * utility * (shared.net + shared.velocity)) / divisor,
        referenceBounds: {
          lowerMeanUses: reference.meanUses,
          upperMeanUses: upperReference?.meanUses ?? reference.meanUses,
          omittedTargetOracleIds: [...omittedTargetOracleIds].sort(),
          scope: "target-additional-cost-simplification-bounds" as const,
        },
        reference: {
          ...reference,
          deadline,
          sourceManaCost,
          handExpense,
          consumesSource,
          entry,
          model: policy.costScope,
        },
      };
    });
  return {
    schemaVersion: "ResourceAccessReferenceEvaluation@1" as const,
    visibility: "internal" as const,
    scope: "conditional-role-opportunity-reference" as const,
    policyVersion: policy.version,
    policyHash: hash(policy),
    inputHash,
    referenceTurn,
    referencePlayers,
    assumptions,
    rows,
  };
}

export const resourceAccessReferenceV1Schema = z
  .strictObject({
    schemaVersion: z.literal("ResourceAccessReferenceEvaluation@1"),
    visibility: z.literal("internal"),
    scope: z.literal("conditional-role-opportunity-reference"),
    policyVersion: z.literal("RoleResourceAccessReferencePolicy@1"),
    policyHash: z.string().regex(/^[a-f0-9]{64}$/),
    inputHash: z.string().regex(/^[a-f0-9]{64}$/),
    referenceTurn: accessNatural.positive(),
    referencePlayers: accessNatural.min(2),
    assumptions: z.array(z.string().min(1)).min(1),
    rows: z.array(
      z.strictObject({
        useKey: z.string().regex(/^[a-f0-9]{64}$/),
        oracleId: z.string(),
        definitionId: z.string(),
        locator: z.string(),
        modeHash: z
          .string()
          .regex(/^[a-f0-9]{64}$/)
          .nullable(),
        sourceRegion: z.enum(["main", "command"]),
        referenceTurn: accessNatural.positive(),
        referencePlayers: accessNatural.min(2),
        evidenceIds: z.array(z.string()).min(1),
        handReplenishmentUnits: z.literal(0),
        intrinsicBaseEffectiveness: nonnegative,
        status: z.enum(["reference-evaluated", "partial-reference", "unquantified"]),
        reasons: z.array(z.string()).min(1),
        referenceBounds: z
          .strictObject({
            lowerMeanUses: nonnegative,
            upperMeanUses: nonnegative,
            omittedTargetOracleIds: z.array(z.string()),
            scope: z.literal("target-additional-cost-simplification-bounds"),
          })
          .nullable(),
        totalUnits: nonnegative.nullable(),
        netUnits: nonnegative.nullable(),
        velocityUnits: nonnegative.nullable(),
        engineUnits: nonnegative.nullable(),
        factor: nonnegative.nullable(),
        netFactor: nonnegative.nullable(),
        velocityFactor: nonnegative.nullable(),
        engineFactor: nonnegative.nullable(),
        sharedExpenseFactor: nonnegative.nullable(),
        reference: z
          .strictObject({
            schemaVersion: z.literal("FiniteAccessBudgetExpectation@1"),
            visibility: z.literal("internal"),
            scope: z.literal("finite-cost-capacity-reference"),
            arithmetic: z.literal("exact-integer-subset-masses-and-numeric-expectation"),
            status: z.enum(["evaluated", "source-unpayable-in-reference"]),
            population: accessNatural,
            referenceDraws: accessNatural,
            meanUses: nonnegative,
            numerator: z.string().regex(/^\d+$/),
            totalMass: z.string().regex(/^[1-9]\d*$/),
            distribution: z
              .array(z.strictObject({ uses: accessNatural, mass: z.string().regex(/^[1-9]\d*$/) }))
              .min(1),
            statistics: z.strictObject({ operations: accessNatural, peakStates: accessNatural }),
            deadline: z.enum(["current-turn", "next-turn", "persistent", "resolution"]),
            sourceManaCost: nonnegative,
            handExpense: accessNatural,
            consumesSource: z.boolean(),
            entry: z.boolean(),
            model: z.literal("colour-relaxed-printed-mana-equivalents"),
          })
          .nullable(),
      }),
    ),
  })
  .superRefine((value, context) => {
    if (
      new Set(value.rows.map((row) => row.useKey)).size !== value.rows.length ||
      value.rows.some((row) =>
        row.status !== "unquantified"
          ? row.totalUnits === null ||
            !row.reference ||
            row.netUnits === null ||
            row.velocityUnits === null ||
            row.factor === null ||
            !row.referenceBounds ||
            row.referenceBounds.lowerMeanUses > row.referenceBounds.upperMeanUses + 1e-10 ||
            Math.abs(row.totalUnits - row.netUnits - row.velocityUnits) > 1e-9
          : row.totalUnits !== null || row.reference !== null || row.factor !== null,
      )
    )
      context.addIssue({
        code: "custom",
        message: "Resource reference status, coverage and quantified units disagree",
      });
  });

const referenceWindowSourceSchema = z.strictObject({
  useKey: z.string().regex(/^[a-f0-9]{64}$/),
  turn: accessNatural.positive().max(30),
  planClaimIds: z
    .array(z.string().min(1))
    .min(1)
    .refine((ids) => new Set(ids).size === ids.length),
  windowContextHash: z.string().regex(/^[a-f0-9]{64}$/),
});
export function evaluateResourceAccessReferenceV2(basic: AccessBasic, rawOptions: unknown = {}) {
  const options = accessReferenceOptionsSchema
      .extend({ sourceWindows: z.array(referenceWindowSourceSchema).optional() })
      .parse(rawOptions),
    policy = ROLE_RESOURCE_ACCESS_REFERENCE_V2_POLICY;
  if (
    ![
      "RoleEvidence@2",
      "RoleEvidence@3",
      "RoleEvidence@4",
      "RoleEvidence@5",
      "RoleEvidence@6",
      "RoleEvidence@7",
      "RoleEvidence@8",
      "RoleEvidence@9",
      "RoleEvidence@10",
      "RoleEvidence@11",
      "RoleEvidence@12",
    ].includes(basic.roleEffectiveness.schemaVersion)
  )
    throw new Error("Top-library reference requires its explicit RoleEvidence@2 producer");
  const modes = projectTopLibraryAccessModes(basic);
  if (hash(modes) !== hash(basic.roleEffectiveness.topLibraryAccessModes))
    throw new Error("Top-library source mode binding mismatch");
  const topRows = basic.roleEffectiveness.contributions.filter((row) =>
    modes.some((mode) => mode.modeId === row.modeId),
  );
  const referenceWindowSources = [...(options.sourceWindows ?? [])].sort((a, b) =>
    a.useKey.localeCompare(b.useKey),
  );
  if (
    new Set(referenceWindowSources.map((row) => row.useKey)).size !==
      referenceWindowSources.length ||
    referenceWindowSources.some(
      (window) =>
        !basic.roleEffectiveness.contributions.some(
          (row) => row.channel === "resource-access" && accessUseKey(row) === window.useKey,
        ),
    )
  )
    throw new Error("Reference window lacks a unique bound resource use");
  const legacyRows = basic.roleEffectiveness.contributions.filter((row) => !topRows.includes(row));
  const legacy = evaluateResourceAccessReference(
    { ...basic, roleEffectiveness: { ...basic.roleEffectiveness, contributions: legacyRows } },
    { referenceTurn: options.referenceTurn, referencePlayers: options.referencePlayers },
  );
  const legacyWindowRows = new Map<string, (typeof legacy.rows)[number]>();
  for (const turn of new Set(
    referenceWindowSources
      .filter((window) => legacyRows.some((row) => accessUseKey(row) === window.useKey))
      .map((window) => window.turn),
  )) {
    const selected = legacyRows.filter((row) =>
      referenceWindowSources.some(
        (window) => window.useKey === accessUseKey(row) && window.turn === turn,
      ),
    );
    const packet = evaluateResourceAccessReference(
      { ...basic, roleEffectiveness: { ...basic.roleEffectiveness, contributions: selected } },
      { referenceTurn: turn, referencePlayers: options.referencePlayers },
    );
    for (const row of packet.rows) legacyWindowRows.set(row.useKey, row);
  }
  legacy.rows = legacy.rows.map((row) => legacyWindowRows.get(row.useKey) ?? row);
  const referenceTurn = legacy.referenceTurn,
    referencePlayers = legacy.referencePlayers;
  const rows = topRows.map((row) => {
    const referenceTurn =
      referenceWindowSources.find((window) => window.useKey === accessUseKey(row))?.turn ??
      legacy.referenceTurn;
    const mode = modes.find((mode) => mode.modeId === row.modeId)!,
      fact = basic.cardFacts.find((card) => card.oracleId === row.oracleId)!;
    const card = basic.intrinsicCapabilities.cards.find((card) => card.oracleId === row.oracleId)!,
      ability = card.profile.abilities[Number(row.locator.split("/")[2])];
    const face = fact.faces.find((face) => face.faceIndex === mode.faceIndex)!;
    const common = {
      useKey: accessUseKey(row),
      oracleId: row.oracleId,
      definitionId: row.definitionId,
      locator: row.locator,
      modeHash: hash(mode),
      sourceRegion: fact.zone,
      referenceTurn,
      referencePlayers,
      evidenceIds: mode.evidenceIds,
      handReplenishmentUnits: 0 as const,
      intrinsicBaseEffectiveness: row.baseEffectiveness,
    };
    const unknown = (reason: string) => ({
      ...common,
      status: "unquantified" as const,
      reasons: [reason],
      totalUnits: null,
      netUnits: null,
      velocityUnits: null,
      engineUnits: null,
      factor: null,
      netFactor: null,
      velocityFactor: null,
      engineFactor: null,
      sharedExpenseFactor: null,
      reference: null,
      referenceBounds: null,
    });
    if (mode.status !== "bound" || !("instructions" in ability) || !("queries" in ability))
      return unknown("unbound-top-library-source");
    if (
      ability.functionScope.kind !== "zones" ||
      !ability.functionScope.zones.includes("battlefield")
    )
      return unknown("top-source-region-outside-battlefield-reference");
    if (face.hasVariableMana || (!face.cardTypes.includes("Land") && !face.manaCost))
      return unknown("unquantified-top-source-deployment");
    if (
      "conditions" in ability &&
      ability.conditions.some(
        (condition) =>
          condition.kind !== "cost" && !/^During your turn\.?$/i.test(condition.statement),
      )
    )
      return unknown("top-source-condition-needs-current-state");
    const costs = "costs" in ability ? ability.costs : [];
    if (costs.some((cost) => !["mana", "tap-source", "pay-life"].includes(cost.kind)))
      return unknown("top-source-payment-needs-state");
    if (
      costs.some((cost) => cost.kind === "tap-source") &&
      ((face.cardTypes.includes("Creature") && !fact.keywords.includes("Haste")) ||
        /\benters\b[^.]*\btapped\b/i.test(face.oracleText ?? ""))
    )
      return unknown("top-source-tap-needs-prior-setup");
    const sourceManaCost =
      computeManaCostMv(face.manaCost) +
      costs.reduce(
        (sum, cost) =>
          sum +
          (cost.kind === "mana"
            ? cost.generic + Object.values(cost.pips).reduce((n, pips) => n + pips, 0)
            : 0),
        0,
      );
    if (costs.some((cost) => cost.kind === "pay-life"))
      return unknown("top-source-life-payment-needs-bound-reference");
    const omitted = new Set<string>(),
      reasons = new Set<string>();
    const population: Array<{
      count: number;
      choices: Array<{ mana: number; life: number; land: boolean }>;
    }> = [];
    for (const target of basic.cardFacts.filter((card) => card.zone === "main")) {
      const count = target.quantity - Number(target.oracleId === fact.oracleId);
      if (count <= 0) continue;
      const faces = ["modal_dfc", "split", "adventure"].includes(target.layout)
        ? target.faces
        : target.faces.slice(0, 1);
      const choices = faces.flatMap((targetFace, faceIndex) => {
        if (
          target.layout === "split" &&
          faceIndex > 0 &&
          /\bAftermath\b/i.test(targetFace.oracleText ?? "")
        )
          return [];
        const land = targetFace.cardTypes.includes("Land"),
          manaValue = computeManaCostMv(targetFace.manaCost);
        return mode.permissions.flatMap((permission) => {
          if (
            land &&
            (!permission.allowsLandPlay || permission.timingPermission === "resolution-step")
          )
            return [];
          const matches = permission.selectorRefs.map((locator) => {
            const query = ability.queries[Number(locator.split("/").at(-1))];
            return query?.kind === "objects"
              ? matchesSelectorOnFace(query.objects, targetFace, target.oracleId, {
                  sourceOracleId: fact.oracleId,
                  zone: "stack",
                  layout: target.layout,
                  keywords: target.keywords,
                  manaValue,
                })
              : null;
          });
          if (!matches.includes(true)) {
            if (matches.includes(null)) {
              omitted.add(target.oracleId);
              reasons.add("top-target-selector-needs-state");
            }
            return [];
          }
          if (!land && /\badditional cost to cast\b/i.test(targetFace.oracleText ?? "")) {
            omitted.add(target.oracleId);
            reasons.add("top-target-additional-cost-needs-state");
            return [];
          }
          if (!land && permission.castingPayment === "normal-cost" && !targetFace.manaCost)
            return [];
          return [
            {
              mana: land || permission.castingPayment !== "normal-cost" ? 0 : manaValue,
              life:
                !land && permission.castingPayment === "pay-life-equal-mana-value" ? manaValue : 0,
              land,
            },
          ];
        });
      });
      population.push({ count, choices });
    }
    const n = population.reduce((sum, group) => sum + group.count, 0),
      method =
        n <= ORDERED_LIBRARY_COST_POLICY.exactMaximumPopulation
          ? ("exact" as const)
          : ("seeded" as const);
    const reference = evaluateOrderedLibraryBudget({
      population,
      manaBudget: referenceTurn,
      lifeBudget: policy.referenceLife - 1,
      sourceManaCost,
      maximumUses: mode.maximumUsesPerResolution ?? n,
      landPlaysAvailable: 1,
      method,
      seed: hash({ modeId: mode.modeId, sourceFacts: basic.cardFacts, referenceTurn }),
      sampleCount: ORDERED_LIBRARY_COST_POLICY.sampleCount,
      confidenceLevel: ORDERED_LIBRARY_COST_POLICY.confidenceLevel,
      budget: { maximumOperations: ORDERED_LIBRARY_COST_POLICY.maximumOperations },
    });
    const triggered = mode.eventRefs.length > 0;
    if (triggered)
      reasons.add("conditional-on-declared-trigger-not-frequency-or-self-contained-startup");
    const unitBase = evaluateRoleUnits("resource-access", {
      ...row.factors,
      mana: sourceManaCost,
      repeatable: false,
      scope: 1,
      quality: 1,
    });
    const totalUnits = Math.min(
      policy.baseRolePolicy.maximumUnits,
      reference.meanUses * policy.baseRolePolicy.quality.netDraw * unitBase,
    );
    const engineUnits = mode.accessPattern === "continuous-top" ? totalUnits : 0,
      divisor = row.baseEffectiveness || 1;
    return {
      ...common,
      status: reasons.size ? ("partial-reference" as const) : ("reference-evaluated" as const),
      reasons: ["conditional-ordered-cost-opportunities-not-realized-gain", ...reasons],
      totalUnits,
      netUnits: totalUnits,
      velocityUnits: 0,
      engineUnits,
      factor: totalUnits / divisor,
      netFactor: totalUnits / divisor,
      velocityFactor: 0,
      engineFactor: engineUnits / divisor,
      sharedExpenseFactor: totalUnits / divisor,
      referenceBounds: {
        lowerMeanUses: reference.meanInterval.low,
        upperMeanUses: reference.meanInterval.high,
        omittedTargetOracleIds: [...omitted].sort(),
        scope: "supported-ordered-scenario-sampling-interval" as const,
      },
      reference: {
        ...reference,
        deadline: "reference-window" as const,
        sourceManaCost,
        handExpense: 0,
        consumesSource: false,
        entry: false,
        model: "ordered-colour-relaxed-top-access" as const,
      },
    };
  });
  const body = {
    schemaVersion: "ResourceAccessReferenceEvaluation@2" as const,
    visibility: "internal" as const,
    scope: "conditional-role-opportunity-reference" as const,
    policyVersion: policy.version,
    policyHash: hash(policy),
    referenceTurn,
    referencePlayers,
    referenceWindowSources,
    assumptions: [
      ...legacy.assumptions,
      "Top access follows the observed current card and stops at a blocker; no later card is chosen from an unordered pool.",
      "Top sampling intervals describe the supported cost scenario only, not unknown target costs or a real-game probability.",
    ],
    rows: [...legacy.rows, ...rows],
  };
  return {
    ...body,
    inputHash: hash({ basic, options, policy, legacyInputHash: legacy.inputHash, body }),
  };
}

export type ResourceReferenceEvaluation =
  | ReturnType<typeof evaluateResourceAccessReference>
  | ReturnType<typeof evaluateResourceAccessReferenceV2>;

const orderedLibraryReferenceSchema = z
  .strictObject({
    schemaVersion: z.literal("OrderedLibraryBudgetReference@1"),
    visibility: z.literal("internal"),
    scope: z.literal("ordered-cost-capacity-reference"),
    method: z.enum(["exact-permutations", "counter-sha256-policy-sampling@1"]),
    status: z.enum(["evaluated", "source-unpayable-in-reference"]),
    inputHash: z.string(),
    modelHash: z.string(),
    policyHash: z.string(),
    seedIdentity: z.string(),
    population: accessNatural,
    maximumUses: accessNatural,
    completedSamples: accessNatural,
    confidenceLevel: z.number().gt(0).lt(1).nullable(),
    meanUses: nonnegative,
    meanInterval: z.strictObject({ low: nonnegative, high: nonnegative }),
    totalMass: z.string().regex(/^[1-9]\d*$/),
    numerator: z.string().regex(/^\d+$/),
    distribution: z.array(
      z.strictObject({ uses: accessNatural, mass: z.string().regex(/^[1-9]\d*$/) }),
    ),
    tailIntervals: z.array(
      z.strictObject({
        usesAtLeast: accessNatural.positive(),
        successes: accessNatural,
        low: z.number().min(0).max(1),
        high: z.number().min(0).max(1),
      }),
    ),
    modelSimplificationGap: z.literal("not-quantified"),
    optimizationGap: z.literal("not-quantified"),
    statistics: z.strictObject({ operations: accessNatural }),
    deadline: z.literal("reference-window"),
    sourceManaCost: nonnegative,
    handExpense: z.literal(0),
    consumesSource: z.literal(false),
    entry: z.literal(false),
    model: z.literal("ordered-colour-relaxed-top-access"),
  })
  .superRefine((value, context) => {
    const fail = () =>
      context.addIssue({
        code: "custom",
        message: "Ordered reference masses, trials or intervals do not reconcile",
      });
    if (
      !/^[1-9]\d*$/.test(value.totalMass) ||
      !/^\d+$/.test(value.numerator) ||
      value.distribution.some((row) => !/^[1-9]\d*$/.test(row.mass))
    )
      return;
    const total = BigInt(value.totalMass),
      numerator = BigInt(value.numerator);
    if (
      new Set(value.distribution.map((row) => row.uses)).size !== value.distribution.length ||
      value.distribution.some((row) => row.uses > value.maximumUses) ||
      value.maximumUses > value.population ||
      value.distribution.reduce((sum, row) => sum + BigInt(row.mass), BigInt(0)) !== total ||
      value.distribution.reduce(
        (sum, row) => sum + BigInt(row.uses) * BigInt(row.mass),
        BigInt(0),
      ) !== numerator ||
      Math.abs(value.meanUses - Number(numerator) / Number(total)) > 1e-10
    ) {
      fail();
      return;
    }
    if (value.method === "exact-permutations") {
      if (
        value.completedSamples !== 0 ||
        value.confidenceLevel !== null ||
        value.tailIntervals.length ||
        value.meanInterval.low !== value.meanUses ||
        value.meanInterval.high !== value.meanUses
      )
        fail();
      return;
    }
    if (
      !value.completedSamples ||
      total !== BigInt(value.completedSamples) ||
      value.confidenceLevel === null ||
      value.tailIntervals.length !== value.maximumUses
    ) {
      fail();
      return;
    }
    let low = 0,
      high = 0;
    for (let index = 0; index < value.maximumUses; index++) {
      const row = value.tailIntervals[index],
        successes = Number(
          value.distribution
            .filter((outcome) => outcome.uses >= index + 1)
            .reduce((sum, outcome) => sum + BigInt(outcome.mass), BigInt(0)),
        );
      const expected = calculatePolicySamplingInterval({
        successes,
        sampleCount: value.completedSamples,
        confidenceLevel: value.confidenceLevel,
        intervalCount: value.maximumUses,
        intervalMethod: "simultaneous-Chernoff-KL-Bernoulli@1",
      });
      if (
        row.usesAtLeast !== index + 1 ||
        row.successes !== successes ||
        row.low !== expected.low ||
        row.high !== expected.high
      ) {
        fail();
        return;
      }
      low += expected.low;
      high += expected.high;
    }
    if (value.meanInterval.low !== low || value.meanInterval.high !== high) fail();
  });
const v2ReferenceRowSchema = resourceAccessReferenceV1Schema.shape.rows.element.extend({
  reference: z.union([
    resourceAccessReferenceV1Schema.shape.rows.element.shape.reference,
    orderedLibraryReferenceSchema,
  ]),
  referenceBounds: resourceAccessReferenceV1Schema.shape.rows.element.shape.referenceBounds
    .unwrap()
    .extend({
      scope: z.enum([
        "target-additional-cost-simplification-bounds",
        "supported-ordered-scenario-sampling-interval",
      ]),
    })
    .nullable(),
});
export const resourceAccessReferenceV2Schema = z
  .strictObject({
    ...resourceAccessReferenceV1Schema.shape,
    schemaVersion: z.literal("ResourceAccessReferenceEvaluation@2"),
    policyVersion: z.literal("RoleResourceAccessReferencePolicy@2"),
    referenceWindowSources: z.array(referenceWindowSourceSchema),
    rows: z.array(v2ReferenceRowSchema),
  })
  .superRefine((value, context) => {
    if (
      value.policyHash !== hash(ROLE_RESOURCE_ACCESS_REFERENCE_V2_POLICY) ||
      new Set(value.rows.map((row) => row.useKey)).size !== value.rows.length ||
      new Set(value.referenceWindowSources.map((window) => window.useKey)).size !==
        value.referenceWindowSources.length ||
      value.referenceWindowSources.some(
        (window) =>
          !value.rows.some(
            (row) => row.useKey === window.useKey && row.referenceTurn === window.turn,
          ),
      ) ||
      value.rows.some((row) =>
        row.status === "unquantified"
          ? row.totalUnits !== null || row.factor !== null || row.reference !== null
          : row.totalUnits === null ||
            row.netUnits === null ||
            row.velocityUnits === null ||
            row.factor === null ||
            !row.reference ||
            !row.referenceBounds ||
            Math.abs(row.totalUnits - row.netUnits - row.velocityUnits) > 1e-9 ||
            Math.abs(row.totalUnits - row.intrinsicBaseEffectiveness * row.factor) > 1e-9 ||
            row.referenceBounds.lowerMeanUses > row.referenceBounds.upperMeanUses,
      )
    )
      context.addIssue({
        code: "custom",
        message: "Resource reference status, bound source and quantified units disagree",
      });
  });
export const resourceAccessReferenceSchema = z.union([
  resourceAccessReferenceV1Schema,
  resourceAccessReferenceV2Schema,
]);
