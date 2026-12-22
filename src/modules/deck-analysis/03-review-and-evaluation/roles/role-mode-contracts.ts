import { z } from "zod";

const text = z.string().min(1),
  sha = z.string().regex(/^[a-f0-9]{64}$/),
  index = z.number().int().nonnegative();
export const roleModeAllocationSchema = z
  .strictObject({
    schemaVersion: z.literal("RoleModeAllocation@1"),
    visibility: z.literal("internal"),
    policyHash: sha,
    basisHash: sha,
    contributionsHash: sha,
    scope: z.literal("single-use-structural-allocation"),
    potentialUseKeys: z.array(sha),
    selectedUseKeys: z.array(sha),
    inactiveUseKeys: z.array(sha),
    unquantifiedUses: z.array(z.strictObject({ useKey: sha, oracleId: text, reason: text })),
    groups: z.array(
      z.strictObject({
        groupId: sha,
        oracleId: text,
        faceIndex: index,
        headerEvidenceId: text,
        optionLines: z.array(index).min(1),
        selectedOptionLines: z.array(index),
        minimum: index,
        maximum: index,
        conditionalExpansion: z.boolean(),
        unsupportedReason: text.nullable(),
      }),
    ),
  })
  .superRefine((value, context) => {
    const potential = new Set(value.potentialUseKeys);
    const partition = [
      ...value.selectedUseKeys,
      ...value.inactiveUseKeys,
      ...value.unquantifiedUses.map((use) => use.useKey),
    ];
    if (
      potential.size !== value.potentialUseKeys.length ||
      new Set(partition).size !== partition.length ||
      partition.length !== potential.size ||
      partition.some((key) => !potential.has(key)) ||
      value.groups.some(
        (group) =>
          new Set(group.optionLines).size !== group.optionLines.length ||
          new Set(group.selectedOptionLines).size !== group.selectedOptionLines.length ||
          group.selectedOptionLines.some((line) => !group.optionLines.includes(line)) ||
          group.minimum > group.maximum ||
          group.maximum > group.optionLines.length ||
          (group.unsupportedReason
            ? group.selectedOptionLines.length > 0
            : group.selectedOptionLines.length < group.minimum ||
              group.selectedOptionLines.length > group.maximum),
      )
    ) {
      context.addIssue({
        code: "custom",
        message: "Role mode allocation partition or legal choice cardinality mismatch",
      });
    }
  });
export type RoleModeAllocation = z.infer<typeof roleModeAllocationSchema>;
