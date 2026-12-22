import { bindAccessSource, validatePhysicalAccessState } from "./access-window";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { payWindowCosts, validateWindowCostExpressions } from "../kernel/plan-window-state";
import { v16AbilitySchema } from "@/modules/data-foundation/semantics/rule-declarations-v16";
import type { ManaWindowState } from "./mana-window";
type Basic = Parameters<typeof bindAccessSource>[0];
export type CounterProtectionState = ManaWindowState & {
  physicalProtectionCounters?: Record<string, number>;
  physicalProtectionHexproofUntilTurn?: Record<string, number>;
};
export const BOUND_TARGETED_COUNTER_PROTECTION_POLICY = Object.freeze({
  version: "BoundTargetedCounterProtectionPolicy@1",
  scope: "single-fixed-paid-instant-controlled-creature-positive-counter-and-end-turn-hexproof",
  resources: "current-physical-source-and-color-pool",
  state: "physical-counters-and-controller-turn-expiry-retained",
  continuation:
    "declared-single-response-and-supported-remaining-frame-only-no-later-combat-or-route-execution",
  rules: ["122.1a", "613.4c", "702.11b", "611.2a", "608.2b"],
});
export function compileBoundTargetedCounterProtection(
  basic: Basic,
  ref: { oracleId: string; definitionId: string },
) {
  const bound = bindAccessSource(basic, ref),
    { card, source, fact } = bound,
    face = source.face;
  if (
    card.profile.abilities.length !== 1 ||
    source.ability.kind !== "spell" ||
    !face.cardTypes.includes("Instant") ||
    fact.faces.length !== 1 ||
    card.profile.unmodeledLines.length ||
    ("ruleProcedures" in card.profile && card.profile.ruleProcedures.length)
  )
    return null;
  const a = v16AbilitySchema.parse(source.ability);
  if (
    a.kind !== "spell" ||
    a.functionScope.kind !== "zones" ||
    a.functionScope.zones.length !== 1 ||
    a.functionScope.zones[0] !== "stack" ||
    a.conditions.length ||
    a.instructions.length !== 2 ||
    a.queries.length !== 1 ||
    a.quantities.length !== 1
  )
    return null;
  const q = a.queries[0],
    put = a.instructions[0],
    grant = a.instructions[1],
    quantity = a.quantities[0];
  if (
    q.kind !== "objects" ||
    q.selection !== "target" ||
    q.perspective !== "you" ||
    q.relation !== "controlled-by" ||
    q.location.kind !== "zone" ||
    q.location.zone !== "battlefield" ||
    q.objects.anyOf.length !== 1 ||
    q.objects.anyOf[0].allOf.length !== 1 ||
    q.objects.anyOf[0].allOf[0].kind !== "card-type" ||
    q.objects.anyOf[0].allOf[0].operator !== "is" ||
    q.objects.anyOf[0].allOf[0].value !== "Creature" ||
    quantity.kind !== "constant" ||
    !Number.isSafeInteger(quantity.value) ||
    quantity.value < 1
  )
    return null;
  if (face.oracleText === null) return null;
  const printed = face.oracleText.replace(/\s*\([^)]*\)/g, "").trim(),
    m =
      /^Put (a|one|two|three|four|five|\d+) \+1\/\+1 counters? on target creature you control\. It gains hexproof until end of turn\.$/.exec(
        printed,
      ),
    counts: Record<string, number> = { a: 1, one: 1, two: 2, three: 3, four: 4, five: 5 };
  if (
    !m ||
    Number(counts[m[1]] ?? m[1]) !== quantity.value ||
    put.operation !== "put-counter" ||
    put.duration !== "one-shot" ||
    put.queryKeys.length !== 1 ||
    put.queryKeys[0] !== q.queryKey ||
    put.quantityKeys.length !== 1 ||
    put.quantityKeys[0] !== quantity.quantityKey ||
    !/\+1\/\+1 counter/.test(put.statement) ||
    grant.operation !== "grant-keyword" ||
    !("keyword" in grant) ||
    grant.keyword !== "hexproof" ||
    grant.duration !== "end-of-turn" ||
    grant.queryKeys.length !== 1 ||
    grant.queryKeys[0] !== q.queryKey ||
    grant.quantityKeys.length ||
    !face.manaCost ||
    !validateWindowCostExpressions([face.manaCost]).supported ||
    /[XP]/.test(face.manaCost)
  )
    return null;
  if (
    face.abilityLines.map((l) => l.text).join("\n") !== face.oracleText ||
    face.abilityLines.some(
      (l) => l.text !== l.evidence.excerpt || l.evidence.sourceId !== fact.oracleId,
    )
  )
    throw Error("Counter protection printed evidence mismatch");
  const body = {
    schemaVersion: "BoundTargetedCounterProtectionProgram@1" as const,
    policy: BOUND_TARGETED_COUNTER_PROTECTION_POLICY,
    source: ref,
    faceIndex: face.faceIndex,
    cost: face.manaCost,
    counterCount: quantity.value,
    evidenceIds: bound.bind(card.abilities[0].pointer).evidenceIds,
    profileHash: card.profileHash,
    sourceHash: hash(face),
  };
  return { ...body, programHash: hash(body) };
}
export function executeBoundTargetedCounterProtection(
  basic: Basic,
  program: NonNullable<ReturnType<typeof compileBoundTargetedCounterProtection>>,
  initial: CounterProtectionState,
  sourcePhysicalId: string,
  targetPhysicalId: string,
) {
  validatePhysicalAccessState(basic, initial);
  if (hash(compileBoundTargetedCounterProtection(basic, program.source)) !== hash(program))
    throw Error("Detached counter protection program");
  const src = initial.cards.find((c) => c.physicalId === sourcePhysicalId),
    target = initial.cards.find((c) => c.physicalId === targetPhysicalId);
  if (
    src?.oracleId !== program.source.oracleId ||
    !initial.hand.includes(sourcePhysicalId) ||
    !target ||
    !initial.battlefield.includes(targetPhysicalId) ||
    !basic.cardFacts
      .find((f) => f.oracleId === target.oracleId)!
      .faces.find((f) => f.faceIndex === initial.permanents[targetPhysicalId].faceIndex)!
      .cardTypes.includes("Creature")
  )
    return [];
  for (const [id, count] of Object.entries(initial.physicalProtectionCounters ?? {}))
    if (!initial.battlefield.includes(id) || !Number.isSafeInteger(count) || count < 0)
      throw Error("Unbound physical protection counters");
  return payWindowCosts(
    {
      hand: {},
      battlefield: {},
      graveyard: {},
      command: {},
      tapped: {},
      mana: initial.mana,
      life: initial.life,
    },
    [program.cost],
  ).map((fee) => {
    const state = structuredClone(initial);
    state.mana = fee.mana;
    state.life = fee.life;
    state.hand = state.hand.filter((id) => id !== sourcePhysicalId);
    state.graveyard.push(sourcePhysicalId);
    state.physicalProtectionCounters ??= {};
    state.physicalProtectionCounters[targetPhysicalId] =
      (state.physicalProtectionCounters[targetPhysicalId] ?? 0) + program.counterCount;
    if (!Number.isSafeInteger(state.physicalProtectionCounters[targetPhysicalId]))
      throw Error("Physical protection counter arithmetic exceeded");
    state.physicalProtectionHexproofUntilTurn ??= {};
    state.physicalProtectionHexproofUntilTurn[targetPhysicalId] = state.turn;
    return { state, evidenceIds: [...program.evidenceIds] };
  });
}
