import { z } from "zod";
import {
  comboProcedureCandidateSchema,
  createD13DeckIdentity,
  externalComboProcedureSnapshotSchema,
  retrieveComboCandidatesV2,
} from "@/lib/analysis-v2/combo-retrieval-v2";
import { knownComboEvaluationSchema } from "@/lib/analysis-v2/known-combo-analysis";
import {
  boundAbilityReferenceSchema,
  resolveAbilityReference,
  type BasicInput,
} from "../initial-plan/fixed-plan";

const text = z.string().min(1).max(4000);
const stepRefs = z.array(text).min(1).max(32);
const outlet = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("game-end"),
    stepKeys: stepRefs,
    outcome: z.enum(["you-win", "all-opponents-lose"]),
    description: text,
  }),
  z.strictObject({
    kind: z.literal("sustained-restriction"),
    stepKeys: stepRefs,
    affected: text,
    scope: text,
    maintenance: text,
  }),
  z.strictObject({
    kind: z.literal("repeatable-resource"),
    stepKeys: stepRefs,
    resource: text,
    netPerCycle: z.number().int().positive(),
  }),
  z.strictObject({
    kind: z.literal("finite-benefit"),
    stepKeys: stepRefs,
    description: text,
    limit: text,
  }),
]);
export type ComboOutlet = z.infer<typeof outlet>;
export const comboOutletValuePolicy = {
  schemaVersion: "ComboOutletValuePolicy@1",
  values: {
    "game-end": 4,
    "sustained-restriction": 3,
    "repeatable-resource": 2,
    "finite-benefit": 1,
  },
} as const;
const assessment = knownComboEvaluationSchema.extend({ outlets: z.array(outlet).max(16) });
export const fixedComboResponseSchema = z.strictObject({
  schemaVersion: z.literal("FixedComboResponse@1"),
  evaluations: z.array(assessment).min(1).max(2),
});
type Assessment = z.infer<typeof assessment>;
type Candidates = ReturnType<typeof retrieveComboCandidatesV2>;
export const knownComboCandidatesSchema = z.strictObject({
  schemaVersion: z.literal("FixedComboCandidates@1"),
  outletPolicy: z.strictObject({
    schemaVersion: z.literal(comboOutletValuePolicy.schemaVersion),
    values: z.strictObject({
      "game-end": z.literal(4),
      "sustained-restriction": z.literal(3),
      "repeatable-resource": z.literal(2),
      "finite-benefit": z.literal(1),
    }),
  }),
  sourceMatches: z.number().int().nonnegative(),
  source: externalComboProcedureSnapshotSchema.shape.sourceQuery,
  attribution: text,
  candidates: z.array(comboProcedureCandidateSchema),
  reviews: z.array(
    assessment.extend({
      baseValue: z.literal([1, 2, 3, 4]).nullable(),
      abilityEvidence: z.array(boundAbilityReferenceSchema),
      sourceEvidence: comboProcedureCandidateSchema.shape.evidence,
    }),
  ),
});

export function retrieveFixedCombos(basic: BasicInput, source: unknown) {
  const candidates = retrieveComboCandidatesV2(createD13DeckIdentity(basic.snapshot), source);
  for (const candidate of candidates)
    for (const component of candidate.components) {
      const fact = basic.cardFacts.find((card) => card.oracleId === component.oracleId);
      const usedFace = component.sourceUsedFace;
      if (
        !fact ||
        (usedFace.status === "present" &&
          usedFace.value !== null &&
          !fact.faces.some((face) => face.faceIndex === usedFace.value! - 1))
      ) {
        throw new Error(`Combo component has no pinned face: ${component.oracleId}.`);
      }
    }
  return candidates;
}

export function valueComboAssessment(raw: unknown) {
  const review = assessment.parse(raw);
  const steps = new Map(review.steps.map((step) => [step.stepKey, step]));
  if (
    steps.size !== review.steps.length ||
    review.loop.repeatStepKeys.some((key) => !steps.has(key))
  ) {
    throw new Error("Combo step identity or repetition reference is invalid.");
  }
  if (review.verdict === "supported" && !steps.size)
    throw new Error("Supported combo requires ordered steps.");
  for (const exit of review.outlets) {
    if (
      new Set(exit.stepKeys).size !== exit.stepKeys.length ||
      exit.stepKeys.some((key) => !steps.has(key))
    ) {
      throw new Error("Combo outlet must cite distinct existing steps.");
    }
    if (exit.kind !== "repeatable-resource") continue;
    const net = review.loop.netResourceChanges.filter(
      (change) =>
        change.recipient === "source-controller" &&
        change.resource === exit.resource &&
        change.direction === "gain" &&
        change.amount.kind === "fixed" &&
        change.amount.value === exit.netPerCycle,
    );
    const cycle = review.loop.repeatStepKeys
      .flatMap((key) => steps.get(key)!.resourceChanges)
      .filter(
        (change) => change.resource === exit.resource && change.recipient === "source-controller",
      );
    const computable = cycle.every(
      (change) =>
        change.amount.kind === "fixed" && ["gain", "loss", "none"].includes(change.direction),
    );
    const cycleNet = cycle.reduce((sum, change) => {
      if (change.amount.kind !== "fixed" || change.direction === "none") return sum;
      return sum + (change.direction === "gain" ? change.amount.value : -change.amount.value);
    }, 0);
    if (
      review.loop.kind !== "unbounded-claim" ||
      !net.length ||
      new Set(review.loop.repeatStepKeys).size !== review.loop.repeatStepKeys.length ||
      !computable ||
      cycleNet !== exit.netPerCycle ||
      !exit.stepKeys.every((step) => review.loop.repeatStepKeys.includes(step)) ||
      !review.loop.resetRequirements.length
    ) {
      throw new Error(
        "Repeatable outlet lacks a compatible loop, reset and net resource evidence.",
      );
    }
  }
  const baseValue =
    review.verdict === "supported" && !review.gaps.length && review.outlets.length
      ? Math.max(...review.outlets.map((exit) => comboOutletValuePolicy.values[exit.kind]))
      : null;
  return { ...review, baseValue };
}

export function assembleFixedComboAssessments(
  basic: BasicInput,
  candidates: Candidates,
  outputs: unknown[],
  allowedRules: ReadonlySet<string>,
) {
  const evaluations = outputs.flatMap(
    (output) => fixedComboResponseSchema.parse(output).evaluations,
  );
  const byId = new Map(evaluations.map((evaluation) => [evaluation.candidateId, evaluation]));
  if (byId.size !== candidates.length || byId.size !== evaluations.length)
    throw new Error("Incomplete combo review inventory.");
  return {
    schemaVersion: "FixedComboCandidates@1" as const,
    outletPolicy: comboOutletValuePolicy,
    sourceMatches: candidates.length,
    reviews: candidates.map((candidate) => {
      const review = byId.get(candidate.candidateId);
      if (!review) throw new Error("Unknown or missing combo review identity.");
      if (review.ruleNumbers.some((number) => !allowedRules.has(number)))
        throw new Error("Combo uses a rule outside the pinned excerpts.");
      const participants = new Map(
        candidate.components.map((component) => [component.oracleId, component.requiredQuantity]),
      );
      if (
        review.componentStates.length !== participants.size ||
        new Set(review.componentStates.map((state) => state.oracleId)).size !== participants.size ||
        review.componentStates.some(
          (state) => participants.get(state.oracleId) !== state.requiredQuantity,
        )
      )
        throw new Error("Combo component states differ from source identity.");
      if (new Set(review.evidence.map((item) => item.oracleId)).size !== participants.size)
        throw new Error("Combo review lacks participant evidence.");
      const bind = (evidence: Assessment["evidence"]) =>
        evidence.flatMap((item) => {
          if (!participants.has(item.oracleId))
            throw new Error("Foreign combo evidence participant.");
          if (item.ruleNumbers.some((number) => !allowedRules.has(number)))
            throw new Error("Combo evidence cites an unavailable pinned rule.");
          const fact = basic.cardFacts.find((card) => card.oracleId === item.oracleId)!;
          const validLocators = new Set(
            fact.faces.flatMap((face) => [
              `face[${face.faceIndex}].typeLine`,
              `face[${face.faceIndex}].manaCost`,
              ...face.abilityLines.map((line) => line.evidence.locator),
            ]),
          );
          if (item.locators.some((locator) => !validLocators.has(locator)))
            throw new Error("Unknown combo Oracle locator.");
          const card = basic.intrinsicCapabilities.cards.find(
            (card) => card.oracleId === item.oracleId,
          )!;
          return item.abilityIds.map((id) => {
            // The historical step DTO names ability:<hash>; the audited definition keeps its intrinsic: prefix.
            const definition = card.abilities.find(
              (entry) => `ability:${entry.definitionId.split(":").at(-1)}` === id,
            );
            if (!definition) throw new Error("Foreign combo ability ID.");
            const binding = resolveAbilityReference(basic, {
              oracleId: item.oracleId,
              definitionId: definition.definitionId,
              pointer: definition.pointer,
            });
            if (
              binding.oracleEvidence.some((evidence) => !item.locators.includes(evidence.locator))
            )
              throw new Error("Combo evidence omits the referenced ability's Oracle lines.");
            return binding;
          });
        });
      const abilityEvidence = bind(review.evidence);
      for (const record of [...review.steps, ...review.startingRequirements]) {
        const supplied = new Set(record.evidence.flatMap((item) => item.abilityIds));
        if (record.abilityIds.some((id) => !supplied.has(id)))
          throw new Error("Combo step lacks local ability evidence.");
        abilityEvidence.push(...bind(record.evidence));
      }
      if (
        review.verdict === "supported" &&
        (!abilityEvidence.length || review.steps.some((step) => !step.abilityIds.length))
      ) {
        throw new Error("Supported combo lacks audited step abilities.");
      }
      return {
        ...valueComboAssessment(review),
        abilityEvidence,
        sourceEvidence: candidate.evidence,
      };
    }),
  };
}

export const fixedComboPrompt = [
  "Review only the supplied known source candidates. Return one evaluation per candidate.",
  "Preserve exact participant quantities, initial and ongoing costs, ordering, zones, repeat/reset and net resources. Separate database claims from evidence.",
  "Use rejected or unresolved where the result cannot be supported. List every evidenced outlet and its exact step keys. Do not output numbers for outlet value.",
  "Use the provided ability aliases and exact Oracle locators. Return only JSON conforming to the supplied schema.",
].join("\n");

export const generalComboPrompt = [
  fixedComboPrompt,
  "All ruleNumbers fields may cite only ruleNumber values in the top-level rules.evidence excerpts supplied for this run. Rule numbers mentioned in intrinsic profiles do not make those excerpts available. Omit an unavailable rule citation; never invent or import an excerpt. Preserve the Oracle and ability evidence for each claim.",
].join("\n");
