import { z } from "zod";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { evidenceRefSchema } from "@/lib/workflow/contracts";
import type {
  basicAnalysisHandoffInputSchema,
  basicAnalysisHandoffV5Schema,
  basicAnalysisHandoffV6Schema,
} from "../../01-basic-analysis/contracts";

export type BasicInput = z.infer<
  | typeof basicAnalysisHandoffInputSchema
  | typeof basicAnalysisHandoffV5Schema
  | typeof basicAnalysisHandoffV6Schema
>;
const text = z.string().trim().min(1).max(3000);
const zone = z.enum([
  "library",
  "hand",
  "battlefield",
  "graveyard",
  "exile",
  "command",
  "stack",
  "outside-game",
]);
export const abilityReferenceSchema = z.strictObject({
  oracleId: text,
  definitionId: text,
  pointer: z
    .string()
    .regex(
      /^\/(?:abilities|ruleProcedures)\/\d+(?:\/(?:instructions|queries|conditions|events|costs)\/\d+)?$/,
    ),
});
const claim = z.strictObject({
  description: text,
  evidence: z.array(abilityReferenceSchema).min(1).max(32),
});
const phase = <T extends string>(value: T) => claim.extend({ phase: z.literal(value) });
export const initialPlanResponseSchema = z.strictObject({
  schemaVersion: z.literal("InitialPlanResponse@1"),
  phases: z.tuple([phase("opening"), phase("development"), phase("conversion"), phase("closing")]),
  paths: z
    .array(
      claim.extend({
        commanderDependence: z.enum(["required", "helps", "independent"]),
        requiredZones: z.array(zone).max(8),
        actions: z.array(text).min(1).max(12),
        interruptions: z.array(text).min(1).max(12),
        recovery: text,
        reviewQuestions: z.array(text).min(1).max(12),
      }),
    )
    .min(1)
    .max(8),
});
export type InitialPlanResponse = z.infer<typeof initialPlanResponseSchema>;
export type AbilityReference = z.infer<typeof abilityReferenceSchema>;
export const boundAbilityReferenceSchema = abilityReferenceSchema.extend({
  oracleEvidence: z.array(evidenceRefSchema),
});
const candidate = {
  claimId: z.string().regex(/^initial-plan:[a-f0-9]{64}$/),
  evidence: z.array(boundAbilityReferenceSchema).min(1).max(32),
  status: z.literal("candidate"),
};
export const initialPlanCandidatesSchema = z.strictObject({
  schemaVersion: z.literal("InitialPlanCandidates@1"),
  phases: z.tuple([
    phase("opening").extend(candidate),
    phase("development").extend(candidate),
    phase("conversion").extend(candidate),
    phase("closing").extend(candidate),
  ]),
  paths: z.array(initialPlanResponseSchema.shape.paths.element.extend(candidate)).min(1).max(8),
});

export function resolveAbilityReference(basic: BasicInput, reference: AbilityReference) {
  const card = basic.intrinsicCapabilities.cards.find(
    (card) => card.oracleId === reference.oracleId,
  );
  const facts = basic.cardFacts.find((fact) => fact.oracleId === reference.oracleId);
  const definition = [...(card?.abilities ?? []), ...(card?.ruleProcedures ?? [])].find(
    (entry) => entry.definitionId === reference.definitionId,
  );
  if (
    !card ||
    !facts ||
    !definition ||
    (reference.pointer !== definition.pointer &&
      !reference.pointer.startsWith(`${definition.pointer}/`))
  ) {
    throw new Error(
      `Foreign plan or mechanism evidence: ${reference.oracleId}/${reference.definitionId}.`,
    );
  }
  const resolve = (pointer: string) =>
    pointer
      .split("/")
      .slice(1)
      .reduce<unknown>(
        (value, key) =>
          value !== null && typeof value === "object" && Object.hasOwn(value, key)
            ? (value as Record<string, unknown>)[key]
            : undefined,
        card.profile,
      );
  const origin = z.object({
    faceIndex: z.number().int().nonnegative(),
    lineIndexes: z.array(z.number().int().nonnegative()),
  });
  const binding = z.object({ origin }).parse(resolve(definition.pointer));
  if (resolve(reference.pointer) === undefined)
    throw new Error(`Unknown evidence pointer: ${reference.pointer}.`);
  const lines =
    facts.faces.find((face) => face.faceIndex === binding.origin.faceIndex)?.abilityLines ?? [];
  const oracleEvidence = binding.origin.lineIndexes.map((index) => {
    const line = lines.find((line) => line.lineIndex === index);
    if (!line)
      throw new Error(`Missing Oracle evidence for ${reference.oracleId} at line ${index}.`);
    return line.evidence;
  });
  return { ...reference, oracleEvidence };
}

export function missingNamedEvidence(
  cards: Array<{ oracleId: string; name: string }>,
  statements: string[],
  cited: string[],
) {
  const citedIds = new Set(cited);
  const normalize = (value: string) => value.replaceAll("’", "'");
  const body = normalize(statements.join("\n"));
  return cards
    .filter((card) => !citedIds.has(card.oracleId) && body.includes(normalize(card.name)))
    .map((card) => card.name);
}

export function assembleInitialPlan(basic: BasicInput, raw: unknown) {
  const response = initialPlanResponseSchema.parse(raw);
  const names = basic.cardFacts.filter((card) => !card.faces[0].supertypes.includes("Basic"));
  const bind = <T extends z.infer<typeof claim>>(entry: T, details: string[]) => {
    if (new Set(entry.evidence.map((ref) => hash(ref))).size !== entry.evidence.length)
      throw new Error("Duplicate plan evidence.");
    const missing = missingNamedEvidence(
      names,
      [entry.description, ...details],
      entry.evidence.map((ref) => ref.oracleId),
    );
    if (missing.length)
      throw new Error(
        `Named plan cards lack evidence on their own candidate: ${missing.join(", ")}.`,
      );
    return {
      ...entry,
      claimId: `initial-plan:${hash({ snapshotHash: basic.snapshot.contentHash, entry })}`,
      evidence: entry.evidence.map((ref) => resolveAbilityReference(basic, ref)),
      status: "candidate" as const,
    };
  };
  const commanders = new Set(basic.snapshot.commanders.map((card) => card.oracleId));
  for (const path of response.paths) {
    if (
      path.commanderDependence !== "independent" &&
      !path.evidence.some((ref) => commanders.has(ref.oracleId))
    ) {
      throw new Error("A commander-dependent plan path requires actual commander evidence.");
    }
  }
  return initialPlanCandidatesSchema.parse({
    schemaVersion: "InitialPlanCandidates@1",
    phases: response.phases.map((entry) => bind(entry, [])),
    paths: response.paths.map((entry) =>
      bind(entry, [
        ...entry.actions,
        ...entry.interruptions,
        entry.recovery,
        ...entry.reviewQuestions,
      ]),
    ),
  });
}

export function projectInitialPlanInput(basic: BasicInput) {
  return {
    schemaVersion: "InitialPlanInput@1" as const,
    snapshotHash: basic.snapshot.contentHash,
    deck: basic.snapshot.name,
    commanders: basic.snapshot.commanders.map(({ oracleId, name }) => ({ oracleId, name })),
    cards: basic.cardFacts.map(({ oracleId, name, zone, quantity, faces }) => ({
      oracleId,
      name,
      zone,
      quantity,
      faces: faces.map(({ faceIndex, typeLine, manaCost, oracleText }) => ({
        faceIndex,
        typeLine,
        manaCost,
        oracleText,
      })),
    })),
    capabilities: basic.intrinsicCapabilities.cards.map(
      ({ oracleId, profile, abilities, ruleProcedures }) => ({
        oracleId,
        profile,
        abilities,
        ruleProcedures,
      }),
    ),
    mana: {
      quantities: basic.manaFoundation.quantities,
      curve: basic.manaFoundation.nonlandCurve,
      pipDemand: basic.manaAnalysis.pipDemand,
      landSources: basic.manaAnalysis.landSources,
    },
    searchPools: basic.staticSearchPools,
    conditionPools: basic.staticConditionPools,
  };
}

export const initialPlanPrompt = [
  "Analyze only this exact Commander deck and the attached audited abilities. Produce candidate lines, not a final strength score, Bracket or verified combo.",
  "Describe opening, development, conversion and closing in order, then concrete paths, prerequisites, interruptions, recovery and questions for review.",
  "Distinguish casting enchantments from enchantments entering. Distinguish Anikthea's graveyard target, exile, and token copy. Keep alternate costs, restrictions, choices and conditional access explicit.",
  "For Anikthea, choose zero or one target when the trigger is put onto the stack. If the chosen target is still legal, you must exile it on resolution before creating the copy. Zero targets or a sole target that becomes illegal produces no token. Do not describe a separate choice to exile on resolution.",
  "Every statement must cite at least one exact oracleId, definitionId and pointer from the attached ability or rule procedure. Never invent identities or cite other analysis branches.",
  "Use the full card name for any named nonbasic card. Every named card in a phase or in any field of a path (including actions, recovery, interruptions and review questions) must have its own evidence entry in that same phase or path. If a detail does not need a specific card, describe it generically.",
  "Use concise English. Return only JSON conforming to the supplied output schema.",
].join("\n");

export const generalInitialPlanPrompt = [
  "Analyze only this exact Commander deck and the attached audited abilities. Produce candidate lines, not a final strength score, Bracket or verified combo.",
  "Describe opening, development, conversion and closing in order, then concrete paths, prerequisites, interruptions, recovery and questions for review.",
  "Distinguish casting, entering, triggered abilities and activated abilities. Preserve exact zones, targets, choices, costs, timing restrictions and conditional access.",
  "Derive the commander's role and the deck's themes from the supplied card facts and audited abilities.",
  "When commanderDependence is required or helps, cite an actual commander's ability in that same path and explain its contribution. Evidence in another phase or path does not count. Use independent when the path has no evidenced commander contribution.",
  "Every statement must cite at least one exact oracleId, definitionId and pointer from the attached ability or rule procedure. Never invent identities or cite other analysis branches.",
  "Use full card names. Every named card in any phase or path field must have its own evidence entry in that same phase or path.",
  "Use concise English. Return only JSON conforming to the supplied output schema.",
].join("\n");
