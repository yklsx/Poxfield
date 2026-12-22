import { z } from "zod";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import {
  readinessValueEvaluationSchema,
  type ReadinessValueEvaluation,
} from "./readiness-value-contracts";
import { sampledReadinessSchema, conditionalSupportReadinessSchema } from "./d14-sampled-contracts";
import { knownComboWindowInputSchema } from "./d14-readiness-contracts";
import type { BasicAnalysisHandoffV9 } from "../../01-basic-analysis/basic-v2";
import type { AdvancedAnalysisHandoffV4 } from "../../02-advanced-analysis/workflow-v2";
import type { FinalLedgerV2, JointFeasibilityReport } from "../contracts";

export const READINESS_VALUE_POLICY = Object.freeze({
  version: "ReadinessValuePolicy@1",
  turns: [
    { turn: 5, weight: 0.35 },
    { turn: 7, weight: 0.4 },
    { turn: 10, weight: 0.25 },
  ],
  potentialShare: 0.25,
  modeledShare: 0.75,
  planAlignment: 0.1,
  supportShare: 0.25,
  unknownPlanPotential: 0.15,
  referenceClockThreshold: 0.5,
  comboPressureScale: 3.2,
  supportReduction: "minimum-declared-case-not-joint-threat-probability",
  probabilityAggregation: "none-value-only",
  noMeasurement: "retain-structural-potential-with-null-readiness-not-zero-probability",
});
const text = z.string().min(1),
  sha = z.string().regex(/^[a-f0-9]{64}$/),
  unit = z.number().finite().min(0).max(1);
const point = z
  .strictObject({ turn: z.number().int().positive(), mean: unit, low: unit, high: unit })
  .refine((p) => p.low <= p.mean && p.mean <= p.high, "Invalid readiness point");
const common = {
  verdict: z.enum(["accepted", "rejected", "unresolved"]),
  status: z.enum(["estimated", "unquantified", "not-accepted"]),
  windows: z.array(point),
};
const inputSchema = z.strictObject({
  schemaVersion: z.literal("ReadinessValueInput@1"),
  source: readinessValueEvaluationSchema.shape.source,
  routes: z.array(
    z.strictObject({
      ...common,
      routeId: text,
      eventId: text,
      measurementKind: z.enum(["source-starting-frame", "declared-component-budget"]),
      winRelevant: z.boolean().optional(),
      planClaimIds: z.array(text),
      supportCases: z.array(
        z.strictObject({
          eventId: text,
          kind: z.enum(["counter", "protect", "recover"]),
          windows: z.array(point),
        }),
      ),
    }),
  ),
  plans: z.array(
    z.strictObject({
      ...common,
      claimId: text,
      supportCases: z
        .array(
          z.strictObject({
            eventId: text,
            kind: z.enum(["counter", "protect", "recover"]),
            windows: z.array(point),
          }),
        )
        .optional(),
    }),
  ),
});
type Point = z.infer<typeof point>;
const weighted = (points: Point[], field: "mean" | "low" | "high") => {
  const selected = READINESS_VALUE_POLICY.turns.filter((row) =>
    points.some((point) => point.turn === row.turn),
  );
  const denominator = selected.reduce((sum, row) => sum + row.weight, 0);
  return denominator
    ? selected.reduce(
        (sum, row) => sum + row.weight * points.find((point) => point.turn === row.turn)![field],
        0,
      ) / denominator
    : null;
};
function validateRows(rows: Array<{ status: string; verdict: string; windows: Point[] }>) {
  for (const row of rows) {
    if (
      new Set(row.windows.map((point) => point.turn)).size !== row.windows.length ||
      (row.verdict !== "accepted") !== (row.status === "not-accepted") ||
      (row.status !== "estimated" && row.windows.length)
    )
      throw new Error("Readiness state and measurement identity disagree");
    if (
      row.status === "estimated" &&
      READINESS_VALUE_POLICY.turns.some(
        (turn) => !row.windows.some((point) => point.turn === turn.turn),
      )
    )
      throw new Error("Missing required readiness reference window");
  }
}
/** Reference grades are deterministic assessment inputs, not event probabilities.
 * Every original pointwise sampling interval remains separately available. */
const referenceTurn = (points: Point[]) => {
  const matches = points.filter(
    (point) => point.mean >= READINESS_VALUE_POLICY.referenceClockThreshold,
  );
  return matches.length ? Math.min(...matches.map((point) => point.turn)) : null;
};
export function evaluateReadinessValue(raw: unknown): ReadinessValueEvaluation {
  const input = inputSchema.parse(raw);
  if (
    new Set(input.routes.map((row) => row.routeId)).size !== input.routes.length ||
    new Set(input.plans.map((row) => row.claimId)).size !== input.plans.length
  )
    throw new Error("Duplicate readiness value identity");
  validateRows([...input.routes, ...input.plans]);
  const routes = input.routes.map((row) => {
    const modeled =
        row.verdict === "accepted" &&
        row.status === "estimated" &&
        row.measurementKind === "source-starting-frame",
      referenceGrade = modeled ? weighted(row.windows, "mean") : null;
    const supportCases = row.supportCases.map((item) => {
      if (new Set(item.windows.map((point) => point.turn)).size !== item.windows.length)
        throw new Error("Duplicate support window identity");
      return {
        eventId: item.eventId,
        kind: item.kind,
        referenceGrade: modeled
          ? weighted(
              item.windows.filter((point) => row.windows.some((base) => base.turn === point.turn)),
              "mean",
            )
          : null,
        turns: item.windows.map((point) => point.turn),
      };
    });
    const supported = supportCases.filter((item) => item.referenceGrade !== null),
      supportReferenceGrade = supported.length
        ? Math.min(...supported.map((item) => item.referenceGrade!))
        : null;
    const grade =
      referenceGrade === null
        ? null
        : supportReferenceGrade === null
          ? referenceGrade
          : (1 - READINESS_VALUE_POLICY.supportShare) * referenceGrade +
            READINESS_VALUE_POLICY.supportShare * supportReferenceGrade;
    const accepted = row.verdict === "accepted",
      planClaimIds = [...new Set(row.planClaimIds)].sort(),
      valueFactor = accepted
        ? (READINESS_VALUE_POLICY.potentialShare +
            READINESS_VALUE_POLICY.modeledShare * (grade ?? 0)) *
          (planClaimIds.length ? 1 + READINESS_VALUE_POLICY.planAlignment : 1)
        : 0;
    return {
      routeId: row.routeId,
      eventId: row.eventId,
      verdict: row.verdict,
      basis: !accepted
        ? ("not-accepted" as const)
        : modeled
          ? ("modeled-readiness-reference" as const)
          : ("structural-potential-only" as const),
      referenceGrade,
      supportReferenceGrade,
      referenceTurn: modeled ? referenceTurn(row.windows) : null,
      samplingBounds: modeled
        ? { low: weighted(row.windows, "low")!, high: weighted(row.windows, "high")! }
        : null,
      samplingBoundsScope: "weighted-pointwise-envelope-no-joint-confidence-claim" as const,
      valueFactor,
      planClaimIds,
      supportCases,
      reasonCodes: [
        ...(!accepted
          ? ["rules-not-accepted"]
          : !modeled
            ? [
                row.measurementKind !== "source-starting-frame"
                  ? "component-budget-is-not-source-starting-frame"
                  : "readiness-not-quantified",
              ]
            : []),
        ...(row.supportCases.length && !supported.length
          ? ["no-common-modeled-support-reference-window"]
          : []),
      ],
    };
  });
  const plans = input.plans.map((row) => {
    const accepted = row.verdict === "accepted",
      modeled = accepted && row.status === "estimated",
      base = modeled ? weighted(row.windows, "mean") : null,
      support = (row.supportCases ?? [])
        .map((item) =>
          modeled
            ? weighted(
                item.windows.filter((point) =>
                  row.windows.some((base) => base.turn === point.turn),
                ),
                "mean",
              )
            : null,
        )
        .filter((value): value is number => value !== null),
      supportReferenceGrade = support.length ? Math.min(...support) : null,
      grade =
        base === null
          ? null
          : supportReferenceGrade === null
            ? base
            : (1 - READINESS_VALUE_POLICY.supportShare) * base +
              READINESS_VALUE_POLICY.supportShare * supportReferenceGrade;
    return {
      claimId: row.claimId,
      basis: !accepted
        ? ("not-accepted" as const)
        : modeled
          ? ("modeled-readiness-reference" as const)
          : ("structural-potential-only" as const),
      referenceGrade: base,
      supportReferenceGrade,
      availabilityScore: grade ?? (accepted ? READINESS_VALUE_POLICY.unknownPlanPotential : 0),
      referenceTurn: modeled ? referenceTurn(row.windows) : null,
      reasonCodes: accepted && !modeled ? ["plan-readiness-not-quantified"] : [],
    };
  });
  const planAvailabilityScore = Math.max(0, ...plans.map((row) => row.availabilityScore));
  const clock = (rows: Array<{ verdict: string; status: string; windows: Point[] }>) => {
    const turns = rows
      .filter((row) => row.verdict === "accepted" && row.status === "estimated")
      .flatMap((row) =>
        row.windows
          .filter((point) => point.mean >= READINESS_VALUE_POLICY.referenceClockThreshold)
          .map((point) => point.turn),
      );
    return turns.length ? Math.min(...turns) : null;
  };
  const body = {
    schemaVersion: "ReadinessValueEvaluation@1" as const,
    visibility: "internal" as const,
    scope: "heuristic-value-from-conditional-readiness-not-win-probability" as const,
    policyVersion: READINESS_VALUE_POLICY.version,
    policyHash: hash(READINESS_VALUE_POLICY),
    inputHash: hash(input),
    source: input.source,
    routes,
    plans,
    planAvailabilityScore,
    comboReferenceTurn: clock(
      input.routes.filter(
        (row) => row.winRelevant && row.measurementKind === "source-starting-frame",
      ),
    ),
    planReferenceTurn: clock(input.plans),
    limitations: [
      "Readiness grades modulate heuristic value; they are not probabilities of executing a route or winning a game.",
      "A sampled zero retains its interval. Unquantified readiness remains null and contributes structural potential only.",
      "Declared support cases are separate conditional models; the minimum case grade is not a conjunction or an opposing-interference frequency.",
      "Weighted interval envelopes do not claim joint confidence across turn windows, policy optimality or model accuracy.",
    ],
  };
  return readinessValueEvaluationSchema.parse({ ...body, evaluationHash: hash(body) });
}

/** Validate the parent DTOs and retain exact source identities before scoring. */
export function projectReadinessValue(params: {
  basic: BasicAnalysisHandoffV9;
  advanced: AdvancedAnalysisHandoffV4;
  ledger: FinalLedgerV2;
  feasibility: JointFeasibilityReport;
  sampledReadiness: unknown;
  supportReadiness?: unknown;
  boundedTutorGrammar?: boolean;
  dynamicTutors?: boolean;
  deferredPolicyEvaluation?: boolean;
  sampledChanceDemand?: boolean;
  additionalTutorWindows?: boolean;
  selectionAccessWindows?: boolean;
  modalSelectionWindows?: boolean;
  scheduledDrawWindows?: boolean;
  attachmentDrawWindows?: boolean;
  equipmentProtectionWindows?: boolean;
}) {
  const { basic, advanced, ledger } = params,
    sample = sampledReadinessSchema.parse(params.sampledReadiness),
    support = params.supportReadiness
      ? conditionalSupportReadinessSchema.parse(params.supportReadiness)
      : null;
  if (
    Boolean(params.equipmentProtectionWindows) !==
      (sample.schemaVersion === "JointFeasibilityReport@20") ||
    (support &&
      Boolean(params.equipmentProtectionWindows) !==
        (support.schemaVersion === "ConditionalSupportReadiness@18"))
  )
    throw Error("Equipment numeric readiness requires its exact primary and support contracts");
  if (
    Boolean(params.attachmentDrawWindows) !==
      ["JointFeasibilityReport@19", "JointFeasibilityReport@20"].includes(
        sample.schemaVersion ?? "",
      ) ||
    (support &&
      Boolean(params.attachmentDrawWindows) !==
        ["ConditionalSupportReadiness@17", "ConditionalSupportReadiness@18"].includes(
          support.schemaVersion ?? "",
        ))
  )
    throw Error("Scheduled readiness value requires explicit primary and support versions");
  if (
    Boolean(params.scheduledDrawWindows) !==
      (sample.schemaVersion === "JointFeasibilityReport@18" ||
        ["JointFeasibilityReport@19", "JointFeasibilityReport@20"].includes(
          sample.schemaVersion ?? "",
        )) ||
    (support &&
      Boolean(params.scheduledDrawWindows) !==
        (support.schemaVersion === "ConditionalSupportReadiness@16" ||
          ["ConditionalSupportReadiness@17", "ConditionalSupportReadiness@18"].includes(
            support.schemaVersion ?? "",
          )))
  )
    throw Error("Scheduled readiness value requires explicit primary and support versions");
  if (
    Boolean(params.modalSelectionWindows) !==
      (sample.schemaVersion === "JointFeasibilityReport@17" ||
        sample.schemaVersion === "JointFeasibilityReport@18" ||
        ["JointFeasibilityReport@19", "JointFeasibilityReport@20"].includes(
          sample.schemaVersion ?? "",
        )) ||
    (support &&
      Boolean(params.modalSelectionWindows) !==
        (support.schemaVersion === "ConditionalSupportReadiness@15" ||
          support.schemaVersion === "ConditionalSupportReadiness@16" ||
          ["ConditionalSupportReadiness@17", "ConditionalSupportReadiness@18"].includes(
            support.schemaVersion ?? "",
          )))
  )
    throw Error("Modal readiness value requires its declared source and support version");
  if (
    Boolean(params.selectionAccessWindows) !==
      [
        "JointFeasibilityReport@16",
        "JointFeasibilityReport@17",
        "JointFeasibilityReport@18",
        "JointFeasibilityReport@19",
        "JointFeasibilityReport@20",
      ].includes(sample.schemaVersion) ||
    (support &&
      Boolean(params.selectionAccessWindows) !==
        [
          "ConditionalSupportReadiness@14",
          "ConditionalSupportReadiness@15",
          "ConditionalSupportReadiness@16",
          "ConditionalSupportReadiness@17",
          "ConditionalSupportReadiness@18",
        ].includes(support.schemaVersion))
  )
    throw Error("Selection readiness value requires its declared source and support version");
  if (
    Boolean(params.additionalTutorWindows) !==
      [
        "JointFeasibilityReport@15",
        "JointFeasibilityReport@16",
        "JointFeasibilityReport@17",
        "JointFeasibilityReport@18",
        "JointFeasibilityReport@19",
        "JointFeasibilityReport@20",
      ].includes(sample.schemaVersion) ||
    Boolean(params.sampledChanceDemand) !==
      [
        "JointFeasibilityReport@14",
        "JointFeasibilityReport@15",
        "JointFeasibilityReport@16",
        "JointFeasibilityReport@17",
        "JointFeasibilityReport@18",
        "JointFeasibilityReport@19",
        "JointFeasibilityReport@20",
      ].includes(sample.schemaVersion) ||
    Boolean(params.deferredPolicyEvaluation) !==
      [
        "JointFeasibilityReport@13",
        "JointFeasibilityReport@14",
        "JointFeasibilityReport@15",
        "JointFeasibilityReport@16",
        "JointFeasibilityReport@17",
        "JointFeasibilityReport@18",
        "JointFeasibilityReport@19",
        "JointFeasibilityReport@20",
      ].includes(sample.schemaVersion) ||
    Boolean(params.dynamicTutors) !==
      [
        "JointFeasibilityReport@12",
        "JointFeasibilityReport@13",
        "JointFeasibilityReport@14",
        "JointFeasibilityReport@15",
        "JointFeasibilityReport@16",
        "JointFeasibilityReport@17",
        "JointFeasibilityReport@18",
        "JointFeasibilityReport@19",
        "JointFeasibilityReport@20",
      ].includes(sample.schemaVersion) ||
    Boolean(params.boundedTutorGrammar) !==
      [
        "JointFeasibilityReport@11",
        "JointFeasibilityReport@12",
        "JointFeasibilityReport@13",
        "JointFeasibilityReport@14",
        "JointFeasibilityReport@15",
        "JointFeasibilityReport@16",
        "JointFeasibilityReport@17",
        "JointFeasibilityReport@18",
        "JointFeasibilityReport@19",
        "JointFeasibilityReport@20",
      ].includes(sample.schemaVersion) ||
    ![
      "JointFeasibilityReport@10",
      "JointFeasibilityReport@11",
      "JointFeasibilityReport@12",
      "JointFeasibilityReport@13",
      "JointFeasibilityReport@14",
      "JointFeasibilityReport@15",
      "JointFeasibilityReport@16",
      "JointFeasibilityReport@17",
      "JointFeasibilityReport@18",
      "JointFeasibilityReport@19",
      "JointFeasibilityReport@20",
    ].includes(sample.schemaVersion) ||
    (support &&
      (Boolean(params.additionalTutorWindows) !==
        [
          "ConditionalSupportReadiness@13",
          "ConditionalSupportReadiness@14",
          "ConditionalSupportReadiness@15",
          "ConditionalSupportReadiness@16",
          "ConditionalSupportReadiness@17",
          "ConditionalSupportReadiness@18",
        ].includes(support.schemaVersion) ||
        Boolean(params.sampledChanceDemand) !==
          [
            "ConditionalSupportReadiness@12",
            "ConditionalSupportReadiness@13",
            "ConditionalSupportReadiness@14",
            "ConditionalSupportReadiness@15",
            "ConditionalSupportReadiness@16",
            "ConditionalSupportReadiness@17",
            "ConditionalSupportReadiness@18",
          ].includes(support.schemaVersion) ||
        Boolean(params.deferredPolicyEvaluation) !==
          [
            "ConditionalSupportReadiness@11",
            "ConditionalSupportReadiness@12",
            "ConditionalSupportReadiness@13",
            "ConditionalSupportReadiness@14",
            "ConditionalSupportReadiness@15",
            "ConditionalSupportReadiness@16",
            "ConditionalSupportReadiness@17",
            "ConditionalSupportReadiness@18",
          ].includes(support.schemaVersion) ||
        Boolean(params.dynamicTutors) !==
          [
            "ConditionalSupportReadiness@10",
            "ConditionalSupportReadiness@11",
            "ConditionalSupportReadiness@12",
            "ConditionalSupportReadiness@13",
            "ConditionalSupportReadiness@14",
            "ConditionalSupportReadiness@15",
            "ConditionalSupportReadiness@16",
            "ConditionalSupportReadiness@17",
            "ConditionalSupportReadiness@18",
          ].includes(support.schemaVersion) ||
        Boolean(params.boundedTutorGrammar) !==
          [
            "ConditionalSupportReadiness@9",
            "ConditionalSupportReadiness@10",
            "ConditionalSupportReadiness@11",
            "ConditionalSupportReadiness@12",
            "ConditionalSupportReadiness@13",
            "ConditionalSupportReadiness@14",
            "ConditionalSupportReadiness@15",
            "ConditionalSupportReadiness@16",
            "ConditionalSupportReadiness@17",
            "ConditionalSupportReadiness@18",
          ].includes(support.schemaVersion)))
  )
    throw new Error("Numeric readiness requires its explicit component/tutor model");
  const known = knownComboWindowInputSchema.parse({
    schemaVersion: "KnownComboWindowInput@1",
    snapshotHash: basic.snapshot.contentHash,
    cardFactsHash: hash(basic.cardFacts),
    sourceHandoffHash: hash(advanced),
    evaluationMode: advanced.knownCombos.evaluationMode,
    retrieval: advanced.knownCombos.retrieval,
    routeGroups: advanced.knownCombos.routeGroups,
  });
  if (
    sample.snapshotHash !== basic.snapshot.contentHash ||
    sample.ledgerHash !== hash(ledger) ||
    sample.knownComboInputHash !== hash(known) ||
    (support &&
      (support.snapshotHash !== sample.snapshotHash ||
        support.ledgerHash !== sample.ledgerHash ||
        support.knownComboInputHash !== sample.knownComboInputHash))
  )
    throw new Error("Readiness value source parent mismatch");
  const expectedIds = [
    ...advanced.knownCombos.routeGroups.routes.map((row) => row.routeId),
    ...ledger.finalPlan.paths.map((row) => row.claimId),
  ].sort();
  if (hash(sample.routes.map((row) => row.routeId).sort()) !== hash(expectedIds))
    throw new Error("Readiness value route catalog mismatch");
  const points = (eventId: string) =>
    sample.windows.flatMap((window) => {
      if (!window.estimate) return [];
      const value = window.estimate.routes.find((row) => row.routeId === eventId);
      if (!value) throw new Error("Missing sampled family measurement");
      return [
        {
          turn: window.turn,
          mean: value.estimate,
          low: value.interval.low,
          high: value.interval.high,
        },
      ];
    });
  const commanderIds = new Set(basic.snapshot.commanders.map((card) => card.oracleId));
  const supportFor = (eventId: string) =>
    (support?.eventBindings ?? [])
      .filter((binding) => binding.familyEventId === eventId)
      .map((binding) => {
        const declaration = support!.selection.supportScenarios.find(
          (row) => row.eventId === binding.eventId,
        )!;
        return {
          eventId: binding.eventId,
          kind: declaration.scenario.kind,
          windows: support!.windows.map((window) => {
            const value = window.estimate.routes.find((row) => row.routeId === binding.eventId);
            if (!value) throw new Error("Missing support case estimate");
            return {
              turn: window.turn,
              mean: value.estimate,
              low: value.interval.low,
              high: value.interval.high,
            };
          }),
        };
      });
  const routes = advanced.knownCombos.routeGroups.routes.map((route) => {
    const measured = sample.routes.find((row) => row.routeId === route.routeId)!;
    if (
      measured.rulesVerdict === "accepted" &&
      !ledger.comboStatuses.some(
        (row) => row.routeId === route.routeId && row.finalVerdict === "accepted",
      )
    )
      throw new Error("Readiness value route lacks accepted ledger evidence");
    const planClaimIds = ledger.finalPlan.paths
      .filter(
        (path) =>
          path.verdict === "accepted" &&
          route.components.every(
            (id) =>
              path.keySlotOracleIds.includes(id) ||
              (commanderIds.has(id) && path.commanderDependence === "required"),
          ),
      )
      .map((path) => path.claimId);
    const supportCases = supportFor(measured.eventId);
    const feasible = params.feasibility.comboFeasibilities.find(
      (row) => row.targetId === route.routeId,
    );
    return {
      routeId: route.routeId,
      eventId: measured.eventId,
      verdict: measured.rulesVerdict,
      status: measured.status,
      measurementKind: measured.measurementKind,
      winRelevant:
        feasible?.outletCategory === "direct-win" || feasible?.helperPayoffTier === "win-payoff",
      planClaimIds,
      windows: measured.status === "estimated" ? points(measured.eventId) : [],
      supportCases,
    };
  });
  const plans = ledger.finalPlan.paths.map((path) => {
    const measured = sample.routes.find((row) => row.routeId === path.claimId)!;
    if (
      path.verdict === "accepted" &&
      !ledger.entries.some(
        (entry) =>
          entry.kind === "plan-path" &&
          entry.sourceId === path.claimId &&
          entry.finalVerdict === "accepted" &&
          !entry.dependencyBlocked,
      )
    )
      throw new Error("Readiness value plan dependency is not accepted");
    return {
      claimId: path.claimId,
      verdict: measured.rulesVerdict,
      status: measured.status,
      windows: measured.status === "estimated" ? points(measured.eventId) : [],
      supportCases: supportFor(measured.eventId),
    };
  });
  return evaluateReadinessValue({
    schemaVersion: "ReadinessValueInput@1",
    source: {
      snapshotHash: sample.snapshotHash,
      ledgerHash: sample.ledgerHash,
      sampledReportHash: hash(sample),
      supportReportHash: support ? hash(support) : null,
    },
    routes,
    plans,
  });
}
export function readinessComboPressure(effectiveContribution: number) {
  if (!Number.isFinite(effectiveContribution) || effectiveContribution < 0)
    throw new Error("Invalid readiness contribution");
  return 1 - Math.exp(-effectiveContribution / READINESS_VALUE_POLICY.comboPressureScale);
}
