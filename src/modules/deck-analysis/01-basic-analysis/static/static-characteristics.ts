import { z } from "zod";
import type { CardFactProfile } from "@/lib/workflow/contracts";
import { ruleEvidenceSchema } from "@/lib/analysis-v2/rule-evidence";
import { createSemanticArtifactHash as hash } from "@/lib/workflow/semantic-cache";
import { STATIC_CHARACTERISTICS_POLICY } from "./static-characteristics-policy";
export { STATIC_CHARACTERISTICS_POLICY };
const text = z.string().min(1),
  sha = z.string().regex(/^[a-f0-9]{64}$/);
export const characteristicProofSchema = z.strictObject({
  definitionId: text,
  profileHash: sha,
  sourceLocator: text,
  abilityPointer: text,
  rule: ruleEvidenceSchema,
});
export const staticCharacteristicsSchema = z.strictObject({
  schemaVersion: z.literal("StaticCardCharacteristics@1"),
  policyVersion: z.literal(STATIC_CHARACTERISTICS_POLICY.version),
  scope: z.literal("intrinsic-front-face"),
  cards: z.array(
    z.strictObject({
      oracleId: text,
      zone: z.enum(["command", "main"]),
      quantity: z.number().int().positive(),
      printedFaceHash: sha,
      cardTypes: z.array(text),
      supertypes: z.array(text),
      subtypes: z.array(text),
      proofs: z.array(characteristicProofSchema),
    }),
  ),
});
export type StaticCharacteristics = z.infer<typeof staticCharacteristicsSchema>;
type Capability = {
  oracleId: string;
  sourceId: string;
  profileHash: string;
  profile: unknown;
  abilities: { key: string; pointer: string; definitionId: string }[];
};
const profileSchema = z
  .object({
    abilities: z.array(
      z
        .object({
          abilityKey: text,
          kind: text,
          origin: z
            .object({ faceIndex: z.number(), lineIndexes: z.array(z.number()) })
            .passthrough(),
          functionScope: z.unknown(),
          ruleNumbers: z.array(text),
          conditions: z.array(z.unknown()),
          instructions: z.array(z.object({ operation: text }).passthrough()),
        })
        .passthrough(),
    ),
  })
  .passthrough();

export function projectStaticCharacteristics(
  facts: CardFactProfile[],
  capabilities: Capability[],
  dependencies: Record<string, unknown>,
): StaticCharacteristics {
  const policy = STATIC_CHARACTERISTICS_POLICY;
  return staticCharacteristicsSchema.parse({
    schemaVersion: "StaticCardCharacteristics@1",
    policyVersion: policy.version,
    scope: policy.scope,
    cards: facts.map((fact) => {
      const face = fact.faces.find((face) => face.faceIndex === 0);
      if (!face) throw new Error("Static characteristics require the printed front face.");
      const subtypes = [...face.subtypes],
        proofs: z.infer<typeof characteristicProofSchema>[] = [];
      const escape = (name: string) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const sourceNames = [...new Set(["This land", face.name, fact.name])].map(escape).join("|");
      const characteristic = new RegExp(
        `^(?:${sourceNames}) is every nonbasic land type\\.(?:\\s+\\([^()]*\\))?$`,
        "iu",
      );
      for (const line of face.abilityLines.filter((line) =>
        characteristic.test(line.text.trim()),
      )) {
        const capability = capabilities.find((card) => card.oracleId === fact.oracleId);
        if (!capability || !face.cardTypes.includes("Land"))
          throw new Error("Static land-type evidence is missing.");
        const profile = profileSchema.parse(capability.profile);
        const index = profile.abilities.findIndex(
          (ability) =>
            ability.kind === "static" &&
            ability.conditions.length === 0 &&
            ability.origin.faceIndex === 0 &&
            ability.origin.lineIndexes.includes(line.lineIndex) &&
            hash(ability.functionScope) === hash({ kind: "rule-defined", ruleNumber: "113.6a" }) &&
            ability.ruleNumbers.includes(policy.rule.ruleNumber) &&
            ability.instructions.some(
              (instruction) => instruction.operation === "grant-land-types",
            ),
        );
        const definition = capability.abilities.find(
          (ability) =>
            ability.pointer === `/abilities/${index}` &&
            ability.key === profile.abilities[index]?.abilityKey,
        );
        if (index < 0 || !definition)
          throw new Error("Accepted characteristic-defining evidence is missing.");
        const dependency = z
          .object({ rulesSha256: sha })
          .passthrough()
          .parse(dependencies[capability.sourceId]);
        if (dependency.rulesSha256 !== policy.rule.sourceSha256)
          throw new Error("Static characteristic rule version/hash mismatch.");
        subtypes.push(
          ...policy.landTypes.filter(
            (type) => !policy.basicLandTypes.some((basic) => basic === type),
          ),
        );
        proofs.push({
          definitionId: definition.definitionId,
          profileHash: capability.profileHash,
          sourceLocator: `face[0].oracleText#line:${line.lineIndex + 1}`,
          abilityPointer: definition.pointer,
          rule: policy.rule,
        });
      }
      return {
        oracleId: fact.oracleId,
        zone: fact.zone,
        quantity: fact.quantity,
        printedFaceHash: hash(face),
        cardTypes: face.cardTypes,
        supertypes: face.supertypes,
        subtypes: [...new Set(subtypes)],
        proofs,
      };
    }),
  });
}

export function projectedCardFacts(
  facts: CardFactProfile[],
  projection: StaticCharacteristics,
): CardFactProfile[] {
  const parsed = staticCharacteristicsSchema.parse(projection);
  if (parsed.cards.length !== facts.length)
    throw new Error("Static characteristic coverage differs from facts.");
  return facts.map((fact) => {
    const row = parsed.cards.find(
      (row) => row.oracleId === fact.oracleId && row.zone === fact.zone,
    );
    const front = fact.faces.find((face) => face.faceIndex === 0);
    if (!row || !front || row.quantity !== fact.quantity || row.printedFaceHash !== hash(front))
      throw new Error("Static characteristic facts mismatch.");
    return {
      ...fact,
      faces: fact.faces.map((face) =>
        face.faceIndex === 0
          ? {
              ...face,
              cardTypes: [...row.cardTypes],
              supertypes: [...row.supertypes],
              subtypes: [...row.subtypes],
            }
          : face,
      ),
    };
  });
}
