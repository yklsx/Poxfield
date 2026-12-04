import { z } from "zod";
import { analyzeManaBase, type ManaCard } from "@/lib/tier0/mana";
import {
  NodeExecutionError,
  type NodeManifest,
  type ResolvedDeckSnapshot,
  type SnapshotCard,
} from "@/lib/workflow/contracts";

export const manaPolicySchema = z.object({
  version: z.string().min(1),
  model: z.enum(["land-only", "producer-aware"]),
});

export type ManaPolicy = z.infer<typeof manaPolicySchema>;

const colorRecordSchema = z.object({
  W: z.number(), U: z.number(), B: z.number(), R: z.number(), G: z.number(), C: z.number(),
});

export const manaAnalysisSchema = z.object({
  policyVersion: z.string().min(1),
  model: z.literal("land-only"),
  landCount: z.number().int().nonnegative(),
  slowLandCount: z.number().int().nonnegative(),
  flexibleLandCount: z.number().int().nonnegative(),
  auxiliaryProducerCount: z.number().int().nonnegative(),
  pipDensity: z.number().nonnegative(),
  pipDemand: colorRecordSchema,
  landSources: colorRecordSchema,
  auxiliarySources: colorRecordSchema,
  coverage: z.record(z.string(), z.object({
    demandShare: z.number().nonnegative(),
    productionShare: z.number().nonnegative(),
    ratio: z.number().nonnegative().nullable(),
  })),
  landDrops: z.array(z.object({ turn: z.number().int().positive(), probability: z.number().min(0).max(1) })),
  cards: z.array(z.object({
    name: z.string().min(1),
    quantity: z.number().int().positive(),
    targetTurn: z.number().int().positive(),
    onCurveProbability: z.number().min(0).max(1),
    timeline: z.array(z.number().min(0).max(1)),
  })),
});

export const D12_MANA_ANALYSIS_MANIFEST: NodeManifest = {
  nodeId: "D-12",
  version: "1.1.0",
  kind: "deterministic",
  responsibility: "Calculate reproducible mana demand, production, land drops, and castability.",
  inputSchema: "ResolvedDeckSnapshot@1 + ManaPolicy@1",
  outputSchema: "ManaAnalysisResult@1",
  dependencies: ["I-04"],
  cachePolicy: "snapshot-hash + mana-engine-version + policy-version",
  timeoutMs: 10_000,
  failurePolicy: "abort-workflow",
  owner: "workflow",
};

function toManaCard(card: SnapshotCard): ManaCard {
  return {
    name: card.name,
    quantity: card.quantity,
    cmc: card.manaValue,
    layout: card.layout,
    mana_cost: card.manaCost,
    color_identity: card.colorIdentity,
    type_line: card.typeLine,
    oracle_text: card.oracleText,
    produced_mana: card.producedMana,
  };
}

export function analyzeSnapshotMana(snapshot: ResolvedDeckSnapshot, policy: ManaPolicy) {
  const parsedPolicy = manaPolicySchema.parse(policy);
  if (parsedPolicy.model !== "land-only") {
    throw new NodeExecutionError({
      nodeId: "D-12",
      code: "MANA_MODEL_UNSUPPORTED",
      severity: "error",
      message: `Mana model ${parsedPolicy.model} is not implemented by D-12@1.1.0.`,
      policyVersion: parsedPolicy.version,
    });
  }
  return manaAnalysisSchema.parse({
    ...analyzeManaBase(
    snapshot.commanders.map(toManaCard),
    snapshot.mainboard.map(toManaCard)
    ),
    policyVersion: parsedPolicy.version,
    model: parsedPolicy.model,
  });
}
