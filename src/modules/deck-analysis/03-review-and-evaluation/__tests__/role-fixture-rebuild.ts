import { z } from "zod";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import {
  assembleBasicAnalysisHandoffV9,
  basicAnalysisHandoffV9Schema,
  extractBasicStageV2,
} from "../../01-basic-analysis/basic-v2";
import { analyzeManaV2 } from "../../01-basic-analysis/mana-v2";

/** Explicit deterministic counterfactual for a pinned test fixture. This does
 * not change its source artifact or authorize reuse of its semantic audit. */
export function rebuildRoleAwareFixture(raw: unknown) {
  // Validate the original structural body before rebuilding the changed
  // deterministic projection. Strip retired legacy `cardScores` from frozen fixture JSONs.
  const stripped =
    raw !== null && typeof raw === "object" && "cardScores" in raw
      ? Object.fromEntries(Object.entries(raw as Record<string, unknown>).filter(([k]) => k !== "cardScores"))
      : raw;
  const original = z.strictObject(basicAnalysisHandoffV9Schema.shape).parse(stripped);
  const dependencies: Record<string, { rulesSha256: string }> = {};
  for (const row of original.staticCharacteristics.intrinsic.cards)
    for (const proof of row.proofs) {
      const card = original.intrinsicCapabilities.cards.find(
        (card) => card.oracleId === row.oracleId,
      );
      if (!card || card.profileHash !== proof.profileHash)
        throw new Error("Fixture characteristic source mismatch");
      const rulesSha256 = proof.rule.sourceSha256;
      if (dependencies[card.sourceId] && dependencies[card.sourceId].rulesSha256 !== rulesSha256)
        throw new Error("Fixture rule source mismatch");
      dependencies[card.sourceId] = { rulesSha256 };
    }
  const basicStage = extractBasicStageV2(
    { ...original, semanticDependenciesBySource: dependencies },
    "bound-hand-draw",
  );
  if (hash(basicStage.staticCharacteristics) !== hash(original.staticCharacteristics))
    throw new Error("Fixture static facts changed");
  const manaAnalysis = analyzeManaV2(original.snapshot, {
    policyVersion: "mana-v2@2.3.0",
    model: original.manaAnalysis.model,
    producers: basicStage.producerInputs,
    costReductions: basicStage.costReductionInputs,
    battlefieldColorFixers: basicStage.battlefieldColorFixers,
    untappers: basicStage.entryUntappers,
    earlyDrawEngines: basicStage.earlyDrawInputs,
    effectiveSubtypesByOracle: basicStage.effectiveSubtypesByOracle,
  });
  return assembleBasicAnalysisHandoffV9({ ...original, basicStage, manaAnalysis });
}
