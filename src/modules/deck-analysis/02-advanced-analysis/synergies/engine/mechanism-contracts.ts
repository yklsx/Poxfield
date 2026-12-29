import { z } from "zod";
import type { CardFactProfile } from "@/lib/workflow/contracts";
import type { ForgeCardIR } from "@/modules/data-foundation/forge-compiler/contracts";
import type { SelectorAst } from "@/modules/data-foundation/semantics/selector-evaluator";
import type { projectCardCapabilitiesV2 } from "@/modules/data-foundation/semantics/capability-projection-v2";
import type { RoleAwareBasicHandoff as BasicAnalysisHandoffV7 } from "../../../01-basic-analysis/basic-v2";
import { SYNERGY_BASE_SCORE_POLICY_V1, synergyScoreBreakdownSchema } from "../synergy-scoring-v2";

export const MECHANISM_ENGINE_V2_VERSION = "7.0.0";
export const MECHANISM_POLICY_V2 = {
  version: "MechanismPolicy@2",
  comparisons: 1_000_000,
  relations: 10_000,
  chains: 500,
  maxChainHops: 4,
} as const;

const sha = z.string().regex(/^[a-f0-9]{64}$/);
const text = z.string().min(1);

export const mechanismFamilyV2 = z.enum([
  "cast-trigger",
  "enter-trigger",
  "dies-trigger",
  "token-to-sacrifice",
  "token-to-payoff",
  "zone-supply",
  "copy-enter",
  "copy-recovery",
  "multiplier-synergy",
  "entry-replacement",
  "payment-support",
  "count-support",
  "untap-ramp-synergy",
  "draw-replacement",
  "landfall-supply",
  "counter-synergy",
  "draw-or-life-payoff",
  "cost-reduction-synergy",
  "flicker-etb-synergy",
  "trigger-or-activation-multiplier",
  "opponent-action-enabler",
  "flash-or-topdeck-synergy",
  "shared-graveyard-card",
  "stax-self-conflict",
  "symmetric-wipe-exposure",
]);

export type MechanismFamilyV2 = z.infer<typeof mechanismFamilyV2>;

export const endpointSchema = z.strictObject({
  oracleId: text,
  definitionId: text.nullable(),
  pointer: text,
});

export const mechanismRelationV2Schema = z.strictObject({
  relationId: z.string().regex(/^mechanism-edge-v2:[a-f0-9]{64}$/),
  family: mechanismFamilyV2,
  polarity: z.enum(["synergy", "anti-synergy"]),
  reliabilityTier: z.enum(["unconditional", "conditional", "contested"]),
  from: endpointSchema,
  to: endpointSchema,
  objectOracleIds: z.array(text),
  conditions: z.array(text),
  event: text,
  equivalenceKey: sha,
  candidateScore: z.number().min(0).max(1).optional(),
  candidatePenalty: z.number().min(0).max(1).optional(),
  scoreBreakdown: synergyScoreBreakdownSchema.optional(),
});

export const equivalenceGroupSchema = z.strictObject({
  equivalenceKey: sha,
  family: mechanismFamilyV2,
  polarity: z.enum(["synergy", "anti-synergy"]),
  to: endpointSchema,
  event: text,
  relationCount: z.number().int().positive(),
  memberOracleIds: z.array(text),
  relationIds: z.array(text).min(1),
});

export const mechanismChainV2Schema = z.strictObject({
  mechanismId: z.string().regex(/^mechanism-chain-v2:[a-f0-9]{64}$/),
  relationIds: z.array(text).min(2).max(4),
  oracleIds: z.array(text).min(2).max(4),
  families: z.array(mechanismFamilyV2).min(2).max(4),
});

export const candidateLoopSchema = z.strictObject({
  loopId: z.string().regex(/^candidate-loop:[a-f0-9]{64}$/),
  oracleIds: z.array(text).min(2).max(3),
  relationIds: z.array(text).min(2).max(3),
  families: z.array(mechanismFamilyV2).min(2).max(3),
  status: z.literal("candidate-loop-unverified"),
  reason: text,
});

export const synergyAnchorSchema = z.strictObject({
  oracleId: text,
  anchorRole: z.enum(["payoff-hub", "engine-multiplier", "hybrid-anchor"]),
  activeEdgeCount: z.number().int().positive(),
  weightedSupportCopies: z.number().int().positive(),
  topFamilies: z.array(mechanismFamilyV2).min(1).max(4),
});
export type SynergyAnchorV2 = z.infer<typeof synergyAnchorSchema>;

export const mechanismsV2Schema = z.strictObject({
  schemaVersion: z.literal("MechanismsV2@1"),
  nodeVersion: z.enum(["6.2.0", "6.3.0", "6.4.0", "7.0.0"]),
  policyVersion: z.literal(MECHANISM_POLICY_V2.version),
  scoringPolicyVersion: z.literal(SYNERGY_BASE_SCORE_POLICY_V1.schemaVersion).optional(),
  modelCalls: z.literal(0),
  comparisons: z.number().int().nonnegative().max(MECHANISM_POLICY_V2.comparisons),
  relations: z.array(mechanismRelationV2Schema).max(MECHANISM_POLICY_V2.relations),
  equivalenceGroups: z.array(equivalenceGroupSchema),
  anchors: z.array(synergyAnchorSchema).optional(),
  chains: z.array(mechanismChainV2Schema).max(MECHANISM_POLICY_V2.chains),
  candidateLoops: z.array(candidateLoopSchema),
});

export type MechanismsV2 = z.infer<typeof mechanismsV2Schema>;

export type AbilityDecl = {
  kind: string;
  origin: { faceIndex: number; lineIndexes: number[] };
  conditions: Array<{ kind: string; statement: string }>;
  queries: Array<{
    queryKey: string;
    kind: string;
    selection?: string;
    perspective?: string;
    relation?: string;
    players?: string;
    location?: { kind: string; zone?: string; zones?: string[] };
    objects?: SelectorAst;
    qualifier?: string | null;
  }>;
  quantities?: Array<{
    quantityKey: string;
    kind: string;
    queryKey?: string;
    queryKeys?: string[];
    value?: unknown;
  }>;
  instructions: Array<{
    clauseKey: string;
    operation: string;
    statement: string;
    queryKeys: string[];
    quantityKeys?: string[];
    placements?: Array<{ to?: string }>;
  }>;
  events?: Array<{ kind: string; statement: string; queryKeys: string[] }>;
  costs?: Array<{ kind: string; queryKey?: string; count?: number }>;
};

export type IndexedAbility = {
  fact: CardFactProfile;
  definitionId: string;
  pointer: string;
  ability: AbilityDecl;
};

export const DYNAMIC_LOOP_FAMILIES = new Set<MechanismFamilyV2>([
  "token-to-sacrifice",
  "token-to-payoff",
  "dies-trigger",
  "zone-supply",
  "copy-recovery",
  "untap-ramp-synergy",
  "landfall-supply",
  "counter-synergy",
  "draw-or-life-payoff",
  "flicker-etb-synergy",
  "trigger-or-activation-multiplier",
]);

export function canonicalizeCycle<T extends { relationId: string }>(edges: readonly T[]): T[] {
  if (edges.length <= 1) return [...edges];
  let bestIdx = 0;
  for (let i = 1; i < edges.length; i += 1) {
    if (edges[i].relationId.localeCompare(edges[bestIdx].relationId) < 0) bestIdx = i;
  }
  return [...edges.slice(bestIdx), ...edges.slice(0, bestIdx)];
}

/**
 * S-21@6.1.0: Zero-LLM qualifier-refined synergy, anti-synergy, equivalence-folding,
 * causal multi-hop chain, and candidate-loop discovery engine.
 */

export type SacConsumer = {
  item: IndexedAbility | null;
  fact: CardFactProfile;
  endpoint: z.infer<typeof endpointSchema>;
  selector: SelectorAst | undefined;
  hint: string;
  isRepeatable: boolean;
};

export type ControllerEtbTrigger = {
  item: IndexedAbility;
  eventIdx: number;
  event: NonNullable<AbilityDecl["events"]>[number];
  isSelf: boolean;
};

export type GyConsumer = {
  fact: CardFactProfile;
  endpoint: z.infer<typeof endpointSchema>;
  statement: string;
  requiredTypes: string[];
};

export type OperationEntry = {
  item: IndexedAbility;
  clauseIdx: number;
  clause: AbilityDecl["instructions"][number];
};

export type TriggerEntry = {
  item: IndexedAbility;
  eventIdx: number;
  event: NonNullable<AbilityDecl["events"]>[number];
};

export type AddRelationParams = {
  family: MechanismFamilyV2;
  polarity: "synergy" | "anti-synergy";
  reliabilityTier: "unconditional" | "conditional" | "contested";
  from: z.infer<typeof endpointSchema>;
  to: z.infer<typeof endpointSchema>;
  objectOracleIds: string[];
  conditions: string[];
  event: string;
};

export type MechanismEngineContext = {
  basic: BasicAnalysisHandoffV7;
  effectiveFacts: CardFactProfile[];
  factById: Map<string, CardFactProfile>;
  commanderFacts: CardFactProfile[];
  commanderMaxManaValue: number | undefined;
  cardsByType: Map<string, CardFactProfile[]>;
  permanentCards: CardFactProfile[];
  spellCards: CardFactProfile[];
  planeswalkerCards: CardFactProfile[];
  sagaCards: CardFactProfile[];
  projections: Array<ReturnType<typeof projectCardCapabilitiesV2>>;
  entries: IndexedAbility[];
  entriesByOracle: Map<string, IndexedAbility[]>;
  byOp: Map<string, OperationEntry[]>;
  triggers: TriggerEntry[];
  castHistoryGuardedDefs: Set<string>;
  oneShotDefIds: Set<string>;
  oncePerTurnDefIds?: Set<string>;
  forgeCardsByOracle?: ReadonlyMap<string, ForgeCardIR>;
  tokenCreators: OperationEntry[];
  sacConsumers: SacConsumer[];
  destroyOps: OperationEntry[];
  copyPermanentOps: OperationEntry[];
  gyReturnOps: OperationEntry[];
  relationsByPair: Map<string, z.infer<typeof mechanismRelationV2Schema>>;
  spend: () => void;
  getComparisons: () => number;
  addRelation: (params: AddRelationParams) => void;
  cardEnd: (fact: CardFactProfile) => z.infer<typeof endpointSchema>;
  abEnd: (item: IndexedAbility, suffix: string) => z.infer<typeof endpointSchema>;
  cardTextEnd: (fact: CardFactProfile, suffix: string) => z.infer<typeof endpointSchema>;
};
