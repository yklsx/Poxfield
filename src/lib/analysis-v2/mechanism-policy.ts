import { mechanismCandidatePolicySchema } from "./mechanism-candidates";

/** Selection priorities allocate review budget; they are not ability or power weights. */
const rule = (ruleId: string, producerMethod: string, producerResource: string | null, consumerCost: string | null, consumerKind: string | null, priority: number) => ({
  ruleId, producerMethod, producerResource, producerRecipient: "source-controller", consumerCost, consumerKind, consumerRolePrefix: null, priority,
});
export const S21_MECHANISM_POLICY = mechanismCandidatePolicySchema.parse({
  version: "s21-mechanism-policy@1", maximumPairs: 32, maximumPackages: 16, maximumPackageParticipants: 4,
  maximumSearchOperations: 1000000, commanderPriorityBonus: 1,
  rules: [
    ...["create-token", "create", "put"].map((method) => rule(`tokens-${method}-to-sacrifice`, method, "tokens", "sacrifice", null, 4)),
    ...["return", "put", "reanimate"].map((method) => rule(`creatures-${method}-to-trigger`, method, "creatures", null, "triggered", 3)),
    ...["sacrifice", "discard", "exile"].map((method) => rule(`${method}-event-to-trigger`, method, null, null, "triggered", 3)),
    ...["draw", "select"].map((method) => rule(`${method}-cards-to-trigger`, method, "cards", null, "triggered", 2)),
    ...["damage", "deal-damage", "lose-life", "gain-life"].map((method) => rule(`${method}-life-to-trigger`, method, null, null, "triggered", 2)),
    ...["cast", "play"].map((method) => rule(`${method}-spell-to-trigger`, method, null, null, "triggered", 2)),
  ],
});
