import { z } from "zod";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { buildResolvedDeckSnapshot } from "@/lib/workflow/nodes/i04-snapshot-build";
import { basicAnalysisHandoffV9Schema } from "../../01-basic-analysis/basic-v2";
import { advancedAnalysisHandoffV4Schema } from "../../02-advanced-analysis/workflow-v2";
import {
  finalLedgerV2Schema,
  onlineReviewResultV2Schema,
  type A31ReviewResponseV2,
} from "../contracts";
import { A31_REVIEW_V3_VERSION, validateOnlineReviewV2 } from "./review-audit";
import { A32_LEDGER_V4_VERSION, buildFinalLedgerV2 } from "./final-ledger-v2";

export const REVIEWED_CONTEXT_POLICY = Object.freeze({
  version: "ReviewedContextVerifier@1",
  reviewNodeVersion: A31_REVIEW_V3_VERSION,
  ledgerNodeVersion: A32_LEDGER_V4_VERSION,
  revalidateAuditBody: true,
  rebuildLedger: true,
  rebuildSnapshot: true,
  fixturesRemainUnpublished: true,
  requiredBasicContract: "BasicAnalysisHandoff@9",
});
const sha = z.string().regex(/^[a-f0-9]{64}$/);
export const reviewedContextInputSchema = z.strictObject({
  schemaVersion: z.literal("ReviewedAnalysisContextInput@1"),
  basic: basicAnalysisHandoffV9Schema,
  advanced: advancedAnalysisHandoffV4Schema,
  reviewResult: onlineReviewResultV2Schema,
  finalLedger: finalLedgerV2Schema,
});
export const reviewedContextReceiptSchema = z
  .strictObject({
    schemaVersion: z.literal("ReviewedAnalysisContext@1"),
    visibility: z.literal("internal"),
    verifierVersion: z.literal(REVIEWED_CONTEXT_POLICY.version),
    verifierPolicyHash: sha,
    snapshotHash: sha,
    basicHandoffHash: sha,
    advancedHandoffHash: sha,
    requestPacketHash: sha,
    catalogHash: sha,
    auditHash: sha,
    ledgerBodyHash: sha,
    ledgerContentHash: sha,
    reviewedContextHash: sha,
    reviewNodeVersion: z.literal(A31_REVIEW_V3_VERSION),
    ledgerNodeVersion: z.literal(A32_LEDGER_V4_VERSION),
    reviewExecutionKind: onlineReviewResultV2Schema.shape.provenance.shape.executionKind,
    productionPublished: z.boolean(),
  })
  .superRefine((value, context) => {
    const { reviewedContextHash, ...body } = value;
    if (
      reviewedContextHash !== hash(body) ||
      value.verifierPolicyHash !== hash(REVIEWED_CONTEXT_POLICY)
    ) {
      context.addIssue({
        code: "custom",
        message: "Reviewed context receipt/policy hash mismatch",
      });
    }
    if (value.reviewExecutionKind !== "provider-api" && value.productionPublished) {
      context.addIssue({
        code: "custom",
        message: "A fixture review cannot claim production publication",
      });
    }
  });
export type ReviewedAnalysisContext = z.infer<typeof reviewedContextReceiptSchema>;

/** Verify the original parent data. A self-consistent receipt by itself is not
 * authority to consume claims, nor does this certify semantic/model quality. */
export function verifyReviewedAnalysisContext(raw: unknown): ReviewedAnalysisContext {
  const { basic, advanced, reviewResult, finalLedger } = reviewedContextInputSchema.parse(raw);
  if (
    reviewResult.provenance.executionKind !== "provider-api" &&
    reviewResult.provenance.productionPublished
  ) {
    throw new Error("A fixture review cannot claim production publication");
  }
  const snapshot = basic.snapshot;
  if (
    !snapshot.dataVersions.commanderPolicy ||
    snapshot.dataVersions.cardData !== snapshot.cardDataVersion
  ) {
    throw new Error("Reviewed context snapshot data-version binding mismatch");
  }
  const rebuiltSnapshot = buildResolvedDeckSnapshot({
    draft: {
      name: snapshot.name,
      commanders: snapshot.commanders,
      mainboard: snapshot.mainboard,
      source: snapshot.source,
      unresolvedCardNames: [],
      ambiguousCardNames: [],
    },
    validation: basic.validation,
    dataVersions: {
      ...snapshot.dataVersions,
      cardData: snapshot.cardDataVersion,
      commanderPolicy: snapshot.dataVersions.commanderPolicy,
    },
    createdAt: snapshot.createdAt,
  });
  if (hash(rebuiltSnapshot) !== hash(snapshot))
    throw new Error("Reviewed context snapshot identity/content mismatch");
  const basicHandoffHash = hash(basic),
    advancedHandoffHash = hash(advanced);
  if (
    !basic.validation.validForAnalysis ||
    basic.snapshot.contentHash !== advanced.snapshotHash ||
    advanced.knownCombos.retrieval.deckSnapshotHash !== basic.snapshot.contentHash ||
    advanced.basicHandoffHash !== basicHandoffHash
  )
    throw new Error("Reviewed context handoff binding mismatch");
  const response: A31ReviewResponseV2 = {
    schemaVersion: "A31ReviewResponseV2@1",
    requestPacketHash: reviewResult.requestPacketHash,
    catalogHash: reviewResult.catalogHash,
    decisions: reviewResult.decisions,
    planRevisions: reviewResult.planRevisions,
    crossBranchNotes: reviewResult.crossBranchNotes,
    ...(reviewResult.phaseRevisions !== undefined
      ? { phaseRevisions: reviewResult.phaseRevisions }
      : {}),
    ...(reviewResult.supplementalPaths !== undefined
      ? { supplementalPaths: reviewResult.supplementalPaths }
      : {}),
    ...(reviewResult.deckPlaystyleSummary !== undefined
      ? { deckPlaystyleSummary: reviewResult.deckPlaystyleSummary }
      : {}),
    ...(reviewResult.actionableWatchouts !== undefined
      ? { actionableWatchouts: reviewResult.actionableWatchouts }
      : {}),
  };
  const checked = validateOnlineReviewV2(basic, advanced, {
    schemaVersion: "OnlineReviewPackageV2@1",
    provenance: reviewResult.provenance,
    response,
  });
  if (hash(checked) !== hash(reviewResult))
    throw new Error("Reviewed context audit body or producer mismatch");
  const expectedLedger = buildFinalLedgerV2(advanced, checked);
  if (hash(expectedLedger) !== hash(finalLedger))
    throw new Error("Reviewed context ledger differs from the current audit result");
  const body = {
    schemaVersion: "ReviewedAnalysisContext@1" as const,
    visibility: "internal" as const,
    verifierVersion: REVIEWED_CONTEXT_POLICY.version,
    verifierPolicyHash: hash(REVIEWED_CONTEXT_POLICY),
    snapshotHash: basic.snapshot.contentHash,
    basicHandoffHash,
    advancedHandoffHash,
    requestPacketHash: checked.requestPacketHash,
    catalogHash: checked.catalogHash,
    auditHash: checked.auditHash,
    ledgerBodyHash: finalLedger.ledgerHash,
    ledgerContentHash: hash(finalLedger),
    reviewNodeVersion: A31_REVIEW_V3_VERSION,
    ledgerNodeVersion: A32_LEDGER_V4_VERSION,
    reviewExecutionKind: checked.provenance.executionKind,
    productionPublished: checked.provenance.productionPublished,
  };
  return reviewedContextReceiptSchema.parse({ ...body, reviewedContextHash: hash(body) });
}
