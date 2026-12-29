import { z } from "zod";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import {
  basicAnalysisHandoffV7Schema,
  basicAnalysisHandoffV9Schema,
  type RoleAwareBasicHandoff as BasicAnalysisHandoffV7,
} from "../../01-basic-analysis/basic-v2";
import {
  advancedAnalysisHandoffV4Schema,
  advancedAnalysisHandoffV6Schema,
  type AdvancedAnalysisHandoffV4,
  type AdvancedAnalysisHandoffV6,
} from "../../02-advanced-analysis/workflow-v2";
import { verifyS25DiscoveryResultIntegrity } from "../../02-advanced-analysis/engine-discovery/engine-discovery-v1";
import { M3_INPUT_DISCOVERED_ENGINE_VERSION } from "../audit/discovered-engine-evaluation";
import {
  module3AlignedInputSchema,
  module3AlignedInputV3Schema,
  module3PolicyBundleSchema,
  onlineReviewPackageV2Schema,
  playerIntentDeclarationSchema,
  type Module3AlignedInput,
  type Module3PolicyBundle,
  type OnlineReviewPackageV2,
  type PlayerIntentDeclaration,
} from "../contracts";

export function assertExactSnapshotOracles(
  actualIds: readonly string[],
  expectedIds: ReadonlySet<string>,
  label: string,
): void {
  const seen = new Set<string>();
  for (const id of actualIds) {
    if (seen.has(id)) throw new Error(`M3-INPUT duplicate Oracle ${id} in ${label}.`);
    if (!expectedIds.has(id))
      throw new Error(`M3-INPUT Oracle ${id} in ${label} is outside the pinned deck snapshot.`);
    seen.add(id);
  }
  for (const id of expectedIds) {
    if (!seen.has(id)) throw new Error(`M3-INPUT missing Oracle ${id} in ${label}.`);
  }
}

export function alignModule3Inputs(params: {
  basic: BasicAnalysisHandoffV7;
  advanced: AdvancedAnalysisHandoffV4;
  policies: Module3PolicyBundle;
  reviewPackage: OnlineReviewPackageV2 | null;
  playerIntent: PlayerIntentDeclaration | null;
}): Module3AlignedInput {
  const basic = (
    params.basic.schemaVersion === "BasicAnalysisHandoff@9"
      ? basicAnalysisHandoffV9Schema
      : basicAnalysisHandoffV7Schema
  ).parse(params.basic);
  const advanced = advancedAnalysisHandoffV4Schema.parse(params.advanced);
  const policies = module3PolicyBundleSchema.parse(params.policies);
  const reviewPackage = params.reviewPackage
    ? onlineReviewPackageV2Schema.parse(params.reviewPackage)
    : null;
  const playerIntent = params.playerIntent
    ? playerIntentDeclarationSchema.parse(params.playerIntent)
    : null;

  if (!basic.validation.validForAnalysis) {
    const details = basic.validation.errors.map((e) => `${e.code}: ${e.message}`).join("; ");
    throw new Error(
      `M3-INPUT rejected invalid deck construction handoff (${details || "validation.validForAnalysis=false"}).`,
    );
  }

  const snapshotOracles = new Set([
    ...basic.snapshot.commanders.map((c) => c.oracleId),
    ...basic.snapshot.mainboard.map((c) => c.oracleId),
  ]);
  assertExactSnapshotOracles(
    basic.cardFacts.map((f) => f.oracleId),
    snapshotOracles,
    "basic.cardFacts",
  );
  assertExactSnapshotOracles(
    basic.intrinsicCapabilities.cards.map((c) => c.oracleId),
    snapshotOracles,
    "basic.intrinsicCapabilities",
  );

  if (advanced.snapshotHash !== basic.snapshot.contentHash) {
    throw new Error(
      `M3-INPUT snapshotHash mismatch: basic=${basic.snapshot.contentHash}, advanced=${advanced.snapshotHash}.`,
    );
  }
  if (advanced.knownCombos.retrieval.deckSnapshotHash !== basic.snapshot.contentHash) {
    throw new Error(
      `M3-INPUT combo retrieval deckSnapshotHash mismatch: basic=${basic.snapshot.contentHash}, retrieval=${advanced.knownCombos.retrieval.deckSnapshotHash}.`,
    );
  }
  const basicHandoffHash = hash(basic);
  if (advanced.basicHandoffHash !== basicHandoffHash) {
    throw new Error(
      `M3-INPUT basicHandoffHash mismatch: expected ${basicHandoffHash}, advanced recorded ${advanced.basicHandoffHash}.`,
    );
  }

  return module3AlignedInputSchema.parse({
    schemaVersion:
      basic.schemaVersion === "BasicAnalysisHandoff@9"
        ? "Module3AlignedInput@2"
        : "Module3AlignedInput@1",
    snapshotHash: basic.snapshot.contentHash,
    basicHandoffHash,
    advancedHandoffHash: hash(advanced),
    cardScoresStatus: "absent",
    cardScorePackageHash: null,
    basic,
    advanced,
    policies,
    reviewPackage,
    playerIntent,
  });
}

export function alignModule3InputsV45(
  params: {
    basic: BasicAnalysisHandoffV7;
    advanced: AdvancedAnalysisHandoffV6;
    policies: Module3PolicyBundle;
    reviewPackage: OnlineReviewPackageV2 | null;
    playerIntent: PlayerIntentDeclaration | null;
  },
  roleAware = false,
): z.infer<typeof module3AlignedInputV3Schema> {
  const basic = (roleAware ? basicAnalysisHandoffV9Schema : basicAnalysisHandoffV7Schema).parse(
    params.basic,
  );
  const advanced = advancedAnalysisHandoffV6Schema.parse(params.advanced);
  const policies = module3PolicyBundleSchema.parse(params.policies);
  const reviewPackage = params.reviewPackage
    ? onlineReviewPackageV2Schema.parse(params.reviewPackage)
    : null;
  const playerIntent = params.playerIntent
    ? playerIntentDeclarationSchema.parse(params.playerIntent)
    : null;

  if (!basic.validation.validForAnalysis) {
    const details = basic.validation.errors.map((e) => `${e.code}: ${e.message}`).join("; ");
    throw new Error(
      `M3-INPUT@${M3_INPUT_DISCOVERED_ENGINE_VERSION} rejected invalid deck construction handoff (${details || "validation.validForAnalysis=false"}).`,
    );
  }

  const snapshotOracles = new Set([
    ...basic.snapshot.commanders.map((c) => c.oracleId),
    ...basic.snapshot.mainboard.map((c) => c.oracleId),
  ]);
  assertExactSnapshotOracles(
    basic.cardFacts.map((f) => f.oracleId),
    snapshotOracles,
    "basic.cardFacts",
  );
  assertExactSnapshotOracles(
    basic.intrinsicCapabilities.cards.map((c) => c.oracleId),
    snapshotOracles,
    "basic.intrinsicCapabilities",
  );

  if (advanced.snapshotHash !== basic.snapshot.contentHash) {
    throw new Error(
      `M3-INPUT@${M3_INPUT_DISCOVERED_ENGINE_VERSION} snapshotHash mismatch: basic=${basic.snapshot.contentHash}, advanced=${advanced.snapshotHash}.`,
    );
  }
  const basicHandoffHash = hash(basic);
  if (advanced.basicHandoffHash !== basicHandoffHash) {
    throw new Error(`M3-INPUT@${M3_INPUT_DISCOVERED_ENGINE_VERSION} basicHandoffHash mismatch.`);
  }

  // Strictly verify S-25 discovery integrity against current M1/S-21/S-23 parents (rejects stale/mismatched S-25 results)
  verifyS25DiscoveryResultIntegrity(
    basic,
    advanced.mechanisms,
    advanced.knownCombos,
    advanced.discoveredEngines,
  );

  return module3AlignedInputV3Schema.parse({
    schemaVersion: "Module3AlignedInput@3",
    snapshotHash: basic.snapshot.contentHash,
    basicHandoffHash,
    advancedHandoffHash: hash(advanced),
    cardScoresStatus: "absent",
    cardScorePackageHash: null,
    basic,
    advanced,
    policies,
    reviewPackage,
    playerIntent,
  });
}
