import { z } from "zod";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import type { BasicAnalysisHandoffV9 } from "../../01-basic-analysis/basic-v2";

export const CALCULATION_COVERAGE_POLICY_VERSION = "CalculationCoveragePolicy@1" as const;
const count = z.number().int().nonnegative();
const unit = z.number().finite().min(0).max(1);
export const roleUseCoverageSchema = z
  .strictObject({
    schemaVersion: z.enum([
      "RoleUseCoverage@1",
      "RoleUseCoverage@2",
      "RoleUseCoverage@3",
      "RoleUseCoverage@4",
      "RoleUseCoverage@5",
      "RoleUseCoverage@6",
      "RoleUseCoverage@7",
      "RoleUseCoverage@8",
      "RoleUseCoverage@9",
      "RoleUseCoverage@10",
      "RoleUseCoverage@11",
    ]),
    visibility: z.literal("internal"),
    expectedUseCount: count,
    quantifiedUseCount: count,
    unquantifiedUseCount: count,
    quantificationCoverage: unit,
    uses: z.array(
      z.strictObject({
        useId: z.string().min(1),
        oracleId: z.string().min(1),
        definitionId: z.string().min(1),
        locator: z.string().min(1),
        kind: z.enum([
          "ordinary-role",
          "interaction-mode",
          "protection-mode",
          "conditional-payment",
          "top-library-mode",
          "stack-interaction-mode",
          "lifecycle-mode",
        ]),
        quantified: z.boolean(),
        evidenceIds: z.array(z.string().min(1)).min(1),
        reasonCodes: z.array(z.string().min(1)),
      }),
    ),
  })
  .superRefine((value, context) => {
    if (
      value.schemaVersion === "RoleUseCoverage@1" &&
      value.uses.some((use) => use.kind === "stack-interaction-mode")
    )
      context.addIssue({
        code: "custom",
        message: "Stack mode coverage requires its explicit catalog version",
      });
    if (
      ![
        "RoleUseCoverage@3",
        "RoleUseCoverage@4",
        "RoleUseCoverage@5",
        "RoleUseCoverage@6",
        "RoleUseCoverage@7",
        "RoleUseCoverage@8",
        "RoleUseCoverage@9",
        "RoleUseCoverage@10",
        "RoleUseCoverage@11",
      ].includes(value.schemaVersion) &&
      value.uses.some((use) => use.kind === "lifecycle-mode")
    )
      context.addIssue({
        code: "custom",
        message: "Lifecycle mode coverage requires its explicit catalog version",
      });
    const quantified = value.uses.filter((use) => use.quantified).length;
    const expected = value.uses.length;
    if (
      new Set(value.uses.map((use) => use.useId)).size !== expected ||
      value.expectedUseCount !== expected ||
      value.quantifiedUseCount !== quantified ||
      value.unquantifiedUseCount !== expected - quantified ||
      Math.abs(value.quantificationCoverage - (expected ? quantified / expected : 1)) > 1e-10 ||
      value.uses.some(
        (use) =>
          (!use.quantified && !use.reasonCodes.length) ||
          (use.quantified && use.reasonCodes.length),
      )
    ) {
      context.addIssue({
        code: "custom",
        message: "Role use coverage differs from its unique use catalog",
      });
    }
  });
export type RoleUseCoverage = z.infer<typeof roleUseCoverageSchema>;

/** A coverage denominator describes declared role uses, never cards in hand or
 * wins. Derived channels from one instruction share a use; payment and modal
 * alternatives retain distinct identities. Known zero output is quantified. */
export function buildRoleUseCoverage(
  basic: Pick<BasicAnalysisHandoffV9, "cardFacts" | "roleEffectiveness">,
): RoleUseCoverage {
  const evidence = basic.roleEffectiveness;
  const facts = new Set(basic.cardFacts.map((fact) => fact.oracleId));
  const key = (row: { oracleId: string; definitionId: string; locator: string }) =>
    JSON.stringify([row.oracleId, row.definitionId, row.locator]);
  const ignored = new Set(
    evidence.additionalRoleFacts
      .filter((row) => ["timing-permission", "evasion"].includes(row.effect))
      .map(key),
  );
  for (const mode of evidence.topLibraryAccessModes ?? [])
    if (mode.status === "bound" && mode.accessPattern === "one-shot-top")
      for (const locator of mode.lookLocators) ignored.add(key({ ...mode, locator }));
  const covered = new Set(
    [
      ...evidence.interactionModes,
      ...evidence.protectionModes,
      ...(evidence.stackInteractionModes ?? []),
      ...(evidence.lifecycleRoleModes ?? []),
    ].flatMap((mode) => mode.instructionLocators.map((locator) => key({ ...mode, locator }))),
  );
  for (const mode of evidence.topLibraryAccessModes ?? [])
    for (const locator of mode.instructionLocators) covered.add(key({ ...mode, locator }));
  const ordinary = new Map<
    string,
    { oracleId: string; definitionId: string; locator: string; evidenceIds: string[] }
  >();
  for (const row of [
    ...evidence.roles,
    ...evidence.additionalRoleFacts,
    ...evidence.contributions,
  ]) {
    if (!("modeId" in row && row.modeId) && !ignored.has(key(row)) && !covered.has(key(row)))
      ordinary.set(key(row), row);
  }
  const uses: RoleUseCoverage["uses"] = [];
  const add = (
    row: { oracleId: string; definitionId: string; locator: string; evidenceIds: string[] },
    kind: RoleUseCoverage["uses"][number]["kind"],
    identity: unknown,
    quantified: boolean,
    reasons: string[],
  ) => {
    if (!facts.has(row.oracleId)) throw new Error("Role coverage references an unbound card");
    uses.push({
      useId: "role-use:" + hash([kind, identity]),
      oracleId: row.oracleId,
      definitionId: row.definitionId,
      locator: row.locator,
      kind,
      quantified,
      evidenceIds: [...new Set(row.evidenceIds)].sort(),
      reasonCodes: [...new Set(reasons)].sort(),
    });
  };
  for (const [identity, row] of ordinary) {
    const reasons = evidence.unsupported
      .filter((item) => key(item) === identity)
      .map((item) => item.reason);
    if (
      evidence.drawScaling.some((item) => key(item) === identity) &&
      !evidence.drawScalingReferences?.some(
        (item) => key(item) === identity && item.status !== "unquantified",
      )
    )
      reasons.push("variable-output-needs-state");
    const quantified =
      evidence.contributions.some((item) => !item.modeId && key(item) === identity) &&
      !reasons.length;
    if (!quantified && !reasons.length) reasons.push("unquantified-role-use");
    add(row, "ordinary-role", identity, quantified, reasons);
  }
  for (const mode of evidence.interactionModes) {
    if (
      evidence.lifecycleRoleModes?.some(
        (lifecycle) =>
          lifecycle.oracleId === mode.oracleId &&
          lifecycle.definitionId === mode.definitionId &&
          lifecycle.instructionLocators.includes(mode.locator),
      )
    )
      continue;
    const quantified = mode.baseEffectiveness !== null;
    add(
      mode,
      "interaction-mode",
      mode.modeId,
      quantified,
      quantified
        ? []
        : mode.unsupportedReasons.length
          ? mode.unsupportedReasons
          : ["unquantified-interaction-mode"],
    );
  }
  for (const mode of evidence.protectionModes) {
    if (
      evidence.stackInteractionModes?.some(
        (stack) =>
          stack.oracleId === mode.oracleId &&
          stack.definitionId === mode.definitionId &&
          mode.instructionLocators.every((locator) => stack.instructionLocators.includes(locator)),
      )
    )
      continue;
    if (mode.contributionOwner !== "deck-protection") continue;
    const quantified = mode.baseEffectiveness !== null;
    add(
      mode,
      "protection-mode",
      mode.modeId,
      quantified,
      quantified
        ? []
        : mode.unsupportedReasons.length
          ? mode.unsupportedReasons
          : ["unquantified-protection-mode"],
    );
  }
  for (const mode of evidence.topLibraryAccessModes ?? []) {
    const quantified =
      mode.status === "bound" &&
      evidence.contributions.some(
        (row) => row.modeId === mode.modeId && row.channel === "resource-access",
      );
    add(
      mode,
      "top-library-mode",
      mode.modeId,
      quantified,
      quantified
        ? []
        : mode.reasonCodes.length
          ? mode.reasonCodes
          : ["unquantified-top-library-use"],
    );
  }
  for (const mode of evidence.stackInteractionModes ?? []) {
    if (mode.contributionOwner !== "deck-stack-interaction") continue;
    const quantified = mode.baseEffectiveness !== null;
    add(
      mode,
      "stack-interaction-mode",
      mode.modeId,
      quantified,
      quantified
        ? []
        : mode.unsupportedReasons.length
          ? mode.unsupportedReasons
          : ["unquantified-stack-interaction"],
    );
  }
  for (const mode of evidence.lifecycleRoleModes ?? []) {
    if (mode.restriction?.contributionOwner === "attached-or-source-diagnostic") continue;
    const quantified = mode.status === "reference-evaluated";
    add(
      mode,
      "lifecycle-mode",
      mode.modeId,
      quantified,
      quantified ? [] : mode.reasonCodes.length ? mode.reasonCodes : ["unquantified-lifecycle-use"],
    );
  }
  const paymentIds = new Set<string>();
  for (const mode of evidence.conditionalContributions) {
    // One conditional payment can explain several channels without multiplying coverage obligations.
    const identity = JSON.stringify([
      key(mode),
      mode.exclusiveGroup,
      [...mode.costEvidenceIds].sort(),
    ]);
    if (paymentIds.has(identity)) continue;
    paymentIds.add(identity);
    add(
      { ...mode, evidenceIds: [...mode.evidenceIds, ...mode.costEvidenceIds] },
      "conditional-payment",
      identity,
      false,
      ["conditional-payment-needs-state"],
    );
  }
  uses.sort((a, b) => a.useId.localeCompare(b.useId));
  const quantified = uses.filter((use) => use.quantified).length;
  return roleUseCoverageSchema.parse({
    schemaVersion:
      evidence.schemaVersion === "RoleEvidence@12"
        ? "RoleUseCoverage@11"
        : evidence.schemaVersion === "RoleEvidence@11"
          ? "RoleUseCoverage@10"
          : evidence.schemaVersion === "RoleEvidence@10"
            ? "RoleUseCoverage@9"
            : evidence.schemaVersion === "RoleEvidence@9"
              ? "RoleUseCoverage@8"
              : evidence.schemaVersion === "RoleEvidence@8"
                ? "RoleUseCoverage@7"
                : evidence.schemaVersion === "RoleEvidence@7"
                  ? "RoleUseCoverage@6"
                  : evidence.schemaVersion === "RoleEvidence@6"
                    ? "RoleUseCoverage@5"
                    : evidence.schemaVersion === "RoleEvidence@5"
                      ? "RoleUseCoverage@4"
                      : evidence.schemaVersion === "RoleEvidence@4"
                        ? "RoleUseCoverage@3"
                        : evidence.schemaVersion === "RoleEvidence@3"
                          ? "RoleUseCoverage@2"
                          : "RoleUseCoverage@1",
    visibility: "internal",
    expectedUseCount: uses.length,
    quantifiedUseCount: quantified,
    unquantifiedUseCount: uses.length - quantified,
    quantificationCoverage: uses.length ? quantified / uses.length : 1,
    uses,
  });
}

export const conditionalWindowCoverageSchema = z
  .strictObject({
    scope: z.literal("declared-conditional-probes"),
    expectedProbeCount: count,
    evaluatedProbeCount: count,
    positiveProbeCount: count,
    negativeProbeCount: count,
    unsupportedProbeCount: count,
  })
  .refine(
    (value) =>
      value.evaluatedProbeCount === value.positiveProbeCount + value.negativeProbeCount &&
      value.expectedProbeCount === value.evaluatedProbeCount + value.unsupportedProbeCount,
    "Conditional window coverage counts do not reconcile",
  );
export function summarizeConditionalWindowCoverage(input: {
  frames: ReadonlyArray<{ supported: boolean; unsupported: boolean }>;
}) {
  if (input.frames.some((frame) => frame.supported && frame.unsupported))
    throw new Error("Contradictory conditional window coverage");
  const positive = input.frames.filter((frame) => frame.supported).length;
  const unsupported = input.frames.filter((frame) => frame.unsupported).length;
  return conditionalWindowCoverageSchema.parse({
    scope: "declared-conditional-probes",
    expectedProbeCount: input.frames.length,
    evaluatedProbeCount: input.frames.length - unsupported,
    positiveProbeCount: positive,
    negativeProbeCount: input.frames.length - unsupported - positive,
    unsupportedProbeCount: unsupported,
  });
}

export const calculationCoverageSchema = z.strictObject({
  policyVersion: z.literal(CALCULATION_COVERAGE_POLICY_VERSION),
  intrinsicProjectionCoverage: unit,
  roleEvaluation: roleUseCoverageSchema,
  conditionalWindows: conditionalWindowCoverageSchema,
});
