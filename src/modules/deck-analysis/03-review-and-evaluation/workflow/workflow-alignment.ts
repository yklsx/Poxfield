import { z } from "zod";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import {
  basicAnalysisHandoffV7Schema,
  basicAnalysisHandoffV9Schema,
  type RoleAwareBasicHandoff as BasicAnalysisHandoffV7,
} from "../../01-basic-analysis/basic-v2";
import { validateBasicCardScores } from "../../01-basic-analysis/card-scores";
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

export function alignModule3Inputs(
  params: {
    basic: BasicAnalysisHandoffV7;
    advanced: AdvancedAnalysisHandoffV4;
    policies: Module3PolicyBundle;
    reviewPackage: OnlineReviewPackageV2 | null;
    playerIntent: PlayerIntentDeclaration | null;
  },
  topLibraryConsumer = false,
  stackConsumer = false,
  lifecycleConsumer = false,
  conditionalConsumer = false,
  drawScalingConsumer = false,
  drawTriggerConsumer = false,
  tutorFactsConsumer = false,
  drawPaymentConsumer = false,
  drawOpportunityConsumer = false,
  drawChoiceConsumer = false,
  equipmentConsumer = false,
): Module3AlignedInput {
  if (
    equipmentConsumer !==
    Boolean(
      params.basic.schemaVersion === "BasicAnalysisHandoff@9" &&
      params.basic.roleEffectiveness.schemaVersion === "RoleEvidence@12",
    )
  )
    throw Error("Equipment role evidence requires its explicit review producer");
  if (
    drawChoiceConsumer !==
    Boolean(
      params.basic.schemaVersion === "BasicAnalysisHandoff@9" &&
      ["RoleEvidence@11", "RoleEvidence@12"].includes(
        params.basic.roleEffectiveness.schemaVersion ?? "",
      ),
    )
  )
    throw Error("Per-card choices require their explicit review consumer");
  if (
    drawOpportunityConsumer !==
    Boolean(
      params.basic.schemaVersion === "BasicAnalysisHandoff@9" &&
      ["RoleEvidence@10", "RoleEvidence@11", "RoleEvidence@12"].includes(
        params.basic.roleEffectiveness.schemaVersion,
      ),
    )
  )
    throw Error("Trigger opportunities require their explicit review consumer");
  if (
    drawPaymentConsumer !==
    Boolean(
      params.basic.schemaVersion === "BasicAnalysisHandoff@9" &&
      ["RoleEvidence@9", "RoleEvidence@10", "RoleEvidence@11", "RoleEvidence@12"].includes(
        params.basic.roleEffectiveness.schemaVersion,
      ),
    )
  )
    throw new Error("Scoped draw payments require their explicit review consumer");
  if (
    tutorFactsConsumer !==
    Boolean(
      params.basic.schemaVersion === "BasicAnalysisHandoff@9" &&
      [
        "RoleEvidence@8",
        "RoleEvidence@9",
        "RoleEvidence@10",
        "RoleEvidence@11",
        "RoleEvidence@12",
      ].includes(params.basic.roleEffectiveness.schemaVersion),
    )
  )
    throw new Error("Tutor source facts require their explicit review consumer");
  const basic = (
    params.basic.schemaVersion === "BasicAnalysisHandoff@9"
      ? basicAnalysisHandoffV9Schema
      : basicAnalysisHandoffV7Schema
  ).parse(params.basic);
  if (
    drawTriggerConsumer !==
    Boolean(
      basic.schemaVersion === "BasicAnalysisHandoff@9" &&
      [
        "RoleEvidence@7",
        "RoleEvidence@8",
        "RoleEvidence@9",
        "RoleEvidence@10",
        "RoleEvidence@11",
        "RoleEvidence@12",
      ].includes(basic.roleEffectiveness.schemaVersion),
    )
  )
    throw new Error("Draw trigger factors require their explicit consumer workflow");
  if (
    drawScalingConsumer !==
    Boolean(
      basic.schemaVersion === "BasicAnalysisHandoff@9" &&
      [
        "RoleEvidence@6",
        "RoleEvidence@7",
        "RoleEvidence@8",
        "RoleEvidence@9",
        "RoleEvidence@10",
        "RoleEvidence@11",
        "RoleEvidence@12",
      ].includes(basic.roleEffectiveness.schemaVersion),
    )
  )
    throw new Error("Draw scaling references require their explicit consumer workflow");
  if (
    conditionalConsumer !==
    Boolean(
      basic.schemaVersion === "BasicAnalysisHandoff@9" &&
      [
        "RoleEvidence@5",
        "RoleEvidence@6",
        "RoleEvidence@7",
        "RoleEvidence@8",
        "RoleEvidence@9",
        "RoleEvidence@10",
        "RoleEvidence@11",
        "RoleEvidence@12",
      ].includes(basic.roleEffectiveness.schemaVersion),
    )
  )
    throw new Error("Conditional role references require their explicit consumer workflow");
  if (
    lifecycleConsumer !==
    Boolean(
      basic.schemaVersion === "BasicAnalysisHandoff@9" &&
      [
        "RoleEvidence@4",
        "RoleEvidence@5",
        "RoleEvidence@6",
        "RoleEvidence@7",
        "RoleEvidence@8",
        "RoleEvidence@9",
        "RoleEvidence@10",
        "RoleEvidence@11",
        "RoleEvidence@12",
      ].includes(basic.roleEffectiveness.schemaVersion),
    )
  )
    throw new Error("Lifecycle roles require their explicit consumer workflow");
  if (
    stackConsumer !==
    Boolean(
      basic.schemaVersion === "BasicAnalysisHandoff@9" &&
      [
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
      ].includes(basic.roleEffectiveness.schemaVersion),
    )
  )
    throw new Error("Stack interaction factors require their explicit consumer workflow");
  if (
    !topLibraryConsumer &&
    basic.schemaVersion === "BasicAnalysisHandoff@9" &&
    basic.roleEffectiveness.schemaVersion === "RoleEvidence@2"
  )
    throw new Error(
      "Top-library role evidence requires an explicitly adapted top-library consumer; current review workflows use RoleEvidence@1",
    );
  if (
    topLibraryConsumer &&
    (basic.schemaVersion !== "BasicAnalysisHandoff@9" ||
      (equipmentConsumer
        ? basic.roleEffectiveness.schemaVersion !== "RoleEvidence@12"
        : drawChoiceConsumer
          ? basic.roleEffectiveness.schemaVersion !== "RoleEvidence@11"
          : drawOpportunityConsumer
            ? basic.roleEffectiveness.schemaVersion !== "RoleEvidence@10"
            : drawPaymentConsumer
              ? basic.roleEffectiveness.schemaVersion !== "RoleEvidence@9"
              : tutorFactsConsumer
                ? basic.roleEffectiveness.schemaVersion !== "RoleEvidence@8"
                : drawTriggerConsumer
                  ? basic.roleEffectiveness.schemaVersion !== "RoleEvidence@7"
                  : drawScalingConsumer
                    ? basic.roleEffectiveness.schemaVersion !== "RoleEvidence@6"
                    : conditionalConsumer
                      ? basic.roleEffectiveness.schemaVersion !== "RoleEvidence@5"
                      : lifecycleConsumer
                        ? basic.roleEffectiveness.schemaVersion !== "RoleEvidence@4"
                        : stackConsumer
                          ? basic.roleEffectiveness.schemaVersion !== "RoleEvidence@3"
                          : basic.roleEffectiveness.schemaVersion !== "RoleEvidence@2"))
  )
    throw new Error("Top-library consumer requires RoleEvidence@2");
  const advanced = advancedAnalysisHandoffV4Schema.parse(params.advanced);
  const policies = module3PolicyBundleSchema.parse(params.policies);
  if (
    (basic.schemaVersion === "BasicAnalysisHandoff@9") !==
    Boolean(policies.confidence.calculationCoverage)
  ) {
    throw new Error("M3-INPUT coverage policy does not match the selected basic handoff version");
  }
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

  let cardScoresStatus: "validated" | "absent" = "absent";
  let cardScorePackageHash: string | null = null;
  if (basic.cardScores || advanced.cardScores || advanced.cardScoreLinks) {
    if (!basic.cardScores || !advanced.cardScores) {
      throw new Error(
        "M3-INPUT cardScores presence mismatch between Module 1 and Module 2 handoffs.",
      );
    }
    if (!advanced.cardScoreLinks) {
      throw new Error("M3-INPUT missing advanced.cardScoreLinks when cardScores are present.");
    }
    validateBasicCardScores(basic.snapshot, basic.cardScores);
    validateBasicCardScores(basic.snapshot, advanced.cardScores);
    const basicScoreHash = hash(basic.cardScores);
    const advancedScoreHash = hash(advanced.cardScores);
    if (basicScoreHash !== advancedScoreHash) {
      throw new Error("M3-INPUT cardScores hash mismatch between Module 1 and Module 2 handoffs.");
    }
    if (advanced.cardScoreLinks.scorePackageHash !== basicScoreHash) {
      throw new Error("M3-INPUT cardScoreLinks scorePackageHash mismatch.");
    }
    cardScoresStatus = "validated";
    cardScorePackageHash = basicScoreHash;
  }

  return module3AlignedInputSchema.parse({
    schemaVersion:
      basic.schemaVersion === "BasicAnalysisHandoff@9"
        ? "Module3AlignedInput@2"
        : "Module3AlignedInput@1",
    snapshotHash: basic.snapshot.contentHash,
    basicHandoffHash,
    advancedHandoffHash: hash(advanced),
    cardScoresStatus,
    cardScorePackageHash,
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

  let cardScoresStatus: "validated" | "absent" = "absent";
  let cardScorePackageHash: string | null = null;
  if (basic.cardScores || advanced.cardScores || advanced.cardScoreLinks) {
    if (!basic.cardScores || !advanced.cardScores || !advanced.cardScoreLinks) {
      throw new Error(
        `M3-INPUT@${M3_INPUT_DISCOVERED_ENGINE_VERSION} cardScores symmetry failure between M1 and M2.`,
      );
    }
    validateBasicCardScores(basic.snapshot, basic.cardScores);
    validateBasicCardScores(basic.snapshot, advanced.cardScores);
    const basicScoreHash = hash(basic.cardScores);
    if (
      basicScoreHash !== hash(advanced.cardScores) ||
      advanced.cardScoreLinks.scorePackageHash !== basicScoreHash
    ) {
      throw new Error(`M3-INPUT@${M3_INPUT_DISCOVERED_ENGINE_VERSION} cardScores hash mismatch.`);
    }
    cardScoresStatus = "validated";
    cardScorePackageHash = basicScoreHash;
  }

  return module3AlignedInputV3Schema.parse({
    schemaVersion: "Module3AlignedInput@3",
    snapshotHash: basic.snapshot.contentHash,
    basicHandoffHash,
    advancedHandoffHash: hash(advanced),
    cardScoresStatus,
    cardScorePackageHash,
    basic,
    advanced,
    policies,
    reviewPackage,
    playerIntent,
  });
}
