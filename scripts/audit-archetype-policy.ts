import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { createWorkflowContentHash as hash } from "../src/lib/workflow/content-hash";
import { basicAnalysisHandoffV7Schema } from "../src/modules/deck-analysis/01-basic-analysis/basic-v2";
import { advancedAnalysisHandoffV4Schema } from "../src/modules/deck-analysis/02-advanced-analysis/workflow-v2";
import { classifyDeckArchetypeV3 } from "../src/modules/deck-analysis/02-advanced-analysis/archetype-classifier-v2";
import { reviewEvaluationHandoffSchema } from "../src/modules/deck-analysis/03-review-and-evaluation/contracts";
import { classifyFinalDeckArchetype } from "../src/modules/deck-analysis/03-review-and-evaluation/audit/archetype-finalization";

const [layout, ...directories] = process.argv.slice(2);
if (!["--new14", "--hard10"].includes(layout) || !directories.length) throw new Error("Select --new14 or --hard10 and explicit sample directories.");
const names = layout === "--new14"
  ? ["m1-basic.json", "m2-advanced.json", "m3-handoff.json"]
  : ["m1-basic-handoff.json", "m2-advanced-handoff.json", "m3-review-handoff.json"];
for (const directory of directories) {
  const sources = names.map(name => {
    const path = join(directory, name), bytes = readFileSync(path);
    return { path, sha256: createHash("sha256").update(bytes).digest("hex"), data: JSON.parse(bytes.toString("utf8")) };
  });
  const basic = basicAnalysisHandoffV7Schema.parse(sources[0].data);
  const advanced = advancedAnalysisHandoffV4Schema.parse(sources[1].data);
  const review = reviewEvaluationHandoffSchema.parse(sources[2].data);
  if (hash(basic) !== advanced.basicHandoffHash || hash(basic) !== review.internal.basicHandoffHash
    || hash(advanced) !== review.internal.advancedHandoffHash
    || basic.snapshot.contentHash !== review.internal.snapshotHash) throw new Error("Sealed source identity mismatch: " + directory);
  const candidate = classifyDeckArchetypeV3({ basic, comboRoutes: advanced.knownCombos.routeGroups.routes });
  const final = classifyFinalDeckArchetype(basic, advanced, review.internal.finalLedger, review.internal.jointFeasibility);
  process.stdout.write(JSON.stringify({
    executionKind: "isolated-deterministic-policy-comparison", directory,
    sources: sources.map(({ path, sha256 }) => ({ path, sha256 })), snapshotHash: basic.snapshot.contentHash,
    original: advanced.archetypeClassification ?? null, candidate, final,
    activeTwoCardRoutes: review.internal.featureVector.attribution.activeComboRoutes.filter(route =>
      advanced.knownCombos.routeGroups.routes.some(r => r.routeId === route.routeId && r.components.length === 2)).length,
  }) + "\n");
}
