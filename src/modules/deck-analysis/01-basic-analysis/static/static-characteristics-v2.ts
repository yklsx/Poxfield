import { z } from "zod";
import type { CardFactProfile } from "@/lib/workflow/contracts";
import { createSemanticArtifactHash as hash } from "@/lib/workflow/semantic-cache";
import {
  projectStaticCharacteristics,
  staticCharacteristicsSchema,
  STATIC_CHARACTERISTICS_POLICY,
} from "./static-characteristics";

const text = z.string().min(1);
const sha = z.string().regex(/^[a-f0-9]{64}$/);

export const battlefieldLandGrantSchema = z.strictObject({
  sourceOracleId: text,
  sourceName: text,
  zone: z.enum(["command", "main"]),
  effectKind: z.enum([
    "lands-you-control-every-basic-type",
    "each-land-additional-subtype",
    "nonbasic-lands-override",
  ]),
  affectedScope: z.enum(["lands-you-control", "all-lands", "nonbasic-lands"]),
  grantedSubtypes: z.array(text).min(1),
  preserveExisting: z.boolean(),
  evidenceLocator: text,
  statement: text,
});

export const staticCharacteristicsV2Schema = z.strictObject({
  schemaVersion: z.literal("StaticCardCharacteristics@2"),
  policyVersion: z.literal(STATIC_CHARACTERISTICS_POLICY.version),
  intrinsic: staticCharacteristicsSchema,
  battlefieldContinuousGrants: z.array(battlefieldLandGrantSchema),
  effectiveStaticHash: sha,
});

export type StaticCharacteristicsV2 = z.infer<typeof staticCharacteristicsV2Schema>;

type Capability = Parameters<typeof projectStaticCharacteristics>[1][number];

const BASIC_LAND_TYPES = [...STATIC_CHARACTERISTICS_POLICY.basicLandTypes];

/**
 * Project both intrinsic self-CDAs (`StaticCardCharacteristics@1`) and explicit
 * battlefield-conditional continuous land-type grants (e.g. Dryad of the Ilysian Grove,
 * Prismatic Omen, Urborg, Yavimaya, Blood Moon) without conflating static deck identity
 * with live-battlefield dependency.
 */
export function projectStaticCharacteristicsV2(
  facts: CardFactProfile[],
  capabilities: Capability[],
  dependencies: Record<string, unknown>,
): StaticCharacteristicsV2 {
  const intrinsic = projectStaticCharacteristics(facts, capabilities, dependencies);
  const battlefieldContinuousGrants: z.infer<typeof battlefieldLandGrantSchema>[] = [];

  for (const fact of facts) {
    const front = fact.faces.find((face) => face.faceIndex === 0);
    if (!front) continue;

    for (const line of front.abilityLines) {
      const normalized = line.text.trim();
      if (/^Lands you control are every basic land type\b/i.test(normalized)) {
        battlefieldContinuousGrants.push({
          sourceOracleId: fact.oracleId,
          sourceName: fact.name,
          zone: fact.zone,
          effectKind: "lands-you-control-every-basic-type",
          affectedScope: "lands-you-control",
          grantedSubtypes: [...BASIC_LAND_TYPES],
          preserveExisting: true,
          evidenceLocator: line.evidence.locator,
          statement: normalized,
        });
        continue;
      }

      const additionalMatch =
        /^Each land is a (Plains|Island|Swamp|Mountain|Forest) in addition to its other land types\b/i.exec(
          normalized,
        );
      if (additionalMatch) {
        battlefieldContinuousGrants.push({
          sourceOracleId: fact.oracleId,
          sourceName: fact.name,
          zone: fact.zone,
          effectKind: "each-land-additional-subtype",
          affectedScope: "all-lands",
          grantedSubtypes: [
            additionalMatch[1][0].toUpperCase() + additionalMatch[1].slice(1).toLowerCase(),
          ],
          preserveExisting: true,
          evidenceLocator: line.evidence.locator,
          statement: normalized,
        });
        continue;
      }

      const overrideMatch = /^Nonbasic lands are (Plains|Island|Swamp|Mountain|Forest)s\b/i.exec(
        normalized,
      );
      if (overrideMatch) {
        battlefieldContinuousGrants.push({
          sourceOracleId: fact.oracleId,
          sourceName: fact.name,
          zone: fact.zone,
          effectKind: "nonbasic-lands-override",
          affectedScope: "nonbasic-lands",
          grantedSubtypes: [
            overrideMatch[1][0].toUpperCase() + overrideMatch[1].slice(1).toLowerCase(),
          ],
          preserveExisting: false,
          evidenceLocator: line.evidence.locator,
          statement: normalized,
        });
      }
    }
  }

  return staticCharacteristicsV2Schema.parse({
    schemaVersion: "StaticCardCharacteristics@2",
    policyVersion: STATIC_CHARACTERISTICS_POLICY.version,
    intrinsic,
    battlefieldContinuousGrants,
    effectiveStaticHash: hash({ intrinsic, battlefieldContinuousGrants }),
  });
}
