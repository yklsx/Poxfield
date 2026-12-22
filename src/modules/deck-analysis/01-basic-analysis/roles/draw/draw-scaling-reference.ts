import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import type { BasicAnalysisHandoffV7 } from "../../basic-v2";
import { computeManaCostMv } from "../../mana-v2";
import { ROLE_EFFECTIVENESS_V5_POLICY } from "../role-effectiveness-policy";

type Input = Pick<BasicAnalysisHandoffV7, "cardFacts" | "intrinsicCapabilities">;
type Card = Input["intrinsicCapabilities"]["cards"][number];
type Ability = Extract<
  Card["profile"]["abilities"][number],
  { instructions: unknown; queries: unknown; quantities: unknown }
>;
type Model = {
  oracleId: string;
  definitionId: string;
  locator: string;
  counter: string;
  countersAddedBeforeDraw: number;
  activationMana: number | null;
  quantityRef: string;
  costRefs: string[];
  upkeepObligations: Array<{ locator: string; statement: string }>;
};
export type DrawScalingReference = {
  schemaVersion: "DrawScalingReference@1";
  policyVersion: "RoleEffectivenessPolicy@5";
  referenceId: string;
  oracleId: string;
  faceIndex: number;
  definitionId: string;
  locator: string;
  profileHash: string;
  sourceInputHash: string;
  scope: "conditional-own-turn-use-reference-not-observed-trigger-frequency";
  status: "reference-evaluated" | "known-unavailable" | "unquantified";
  reasonCodes: string[];
  assumptions: string[];
  counter: string;
  initialCounters: number;
  declaredOwnTurnUses: number;
  completedUses: number;
  activationMana: number | null;
  deploymentMana: number | null;
  totalManaPaid: number;
  availableMana: number;
  availableLife: number;
  lifeRemaining: number;
  upkeepLifeLost: number;
  activationLifePaid: number;
  draws: number[];
  firstResolutionHandNet: number | null;
  totalHandNet: number | null;
  meanReferenceHandNet: number | null;
  lifeReferenceFactor: number | null;
  pendingNextUpkeepLifeLoss: number | null;
  unconditionalExpectedCards: null;
  sourceHandExpense: number;
  drawEvidenceIds: string[];
  obligationEvidenceIds: string[];
  uses: Array<{
    ownTurnIndex: number;
    countersBefore: number;
    countersAfter: number;
    drawn: number;
    handExpense: number;
    lifeBefore: number;
    lifeAfter: number;
    manaPaid: number;
  }>;
};

function proof(input: Input, card: Card, ability: Ability, ai: number) {
  const fact = input.cardFacts.find((fact) => fact.oracleId === card.oracleId),
    binding = card.abilities.find(
      (binding) => binding.pointer === "/abilities/" + ai && binding.key === ability.abilityKey,
    );
  if (
    !fact ||
    hash(card.profile) !== card.profileHash ||
    !binding ||
    binding.definitionId !==
      "intrinsic:" +
        hash({
          semanticKey: card.semanticKey,
          profileHash: card.profileHash,
          key: binding.key,
          pointer: binding.pointer,
        })
  )
    throw Error("Draw scaling profile/definition binding mismatch");
  const face = fact.faces.find((face) => face.faceIndex === ability.origin.faceIndex);
  if (!face) throw Error("Draw scaling source face missing");
  const evidenceIds = ability.origin.lineIndexes.map((index) => {
    const line = face.abilityLines.find((line) => line.lineIndex === index);
    if (!line || line.evidence.sourceId !== fact.oracleId || line.evidence.excerpt !== line.text)
      throw Error("Draw scaling source evidence detached");
    return line.evidence.evidenceId;
  });
  if (!evidenceIds.length) throw Error("Draw scaling source evidence missing");
  return { fact, face, binding, evidenceIds };
}
const constant = (ability: Ability, keys: readonly string[]) => {
  const values = ability.quantities.filter((value) => keys.includes(value.quantityKey));
  return values.length === 1 &&
    values[0].kind === "constant" &&
    Number.isSafeInteger(values[0].value) &&
    values[0].value >= 0
    ? values[0].value
    : null;
};
/** A finite single-source capacity reference. It does not create real game
 * events, infer access or survival, or become a route readiness probability. */
export function compileDrawScalingReferences(
  input: Input,
  models: readonly Model[],
  scenario?: Partial<
    Pick<DrawScalingReference, "initialCounters" | "availableMana" | "availableLife">
  > & { ownTurnUses?: number },
): DrawScalingReference[] {
  const p = { ...ROLE_EFFECTIVENESS_V5_POLICY.drawScalingReference, ...scenario },
    sourceInputHash = hash({
      cardFacts: input.cardFacts,
      intrinsicCapabilities: input.intrinsicCapabilities,
    });
  if (
    ![p.initialCounters, p.availableMana, p.availableLife, p.ownTurnUses].every(
      (value) => Number.isSafeInteger(value) && value >= 0,
    ) ||
    !p.ownTurnUses ||
    p.ownTurnUses > 1000
  )
    throw Error("Invalid finite draw scaling reference scenario");
  return models.map((model) => {
    const card = input.intrinsicCapabilities.cards.find((card) => card.oracleId === model.oracleId);
    if (!card) throw Error("Draw scaling source card missing");
    const match = /^\/abilities\/(\d+)\/instructions\/(\d+)$/.exec(model.locator);
    if (!match) throw Error("Draw scaling locator malformed");
    const ai = Number(match[1]),
      ii = Number(match[2]),
      ability = card.profile.abilities[ai] as Ability;
    const { fact, face, binding, evidenceIds } = proof(input, card, ability, ai),
      instruction = ability.instructions[ii];
    if (
      binding.definitionId !== model.definitionId ||
      ability.kind !== "activated" ||
      instruction?.operation !== "draw"
    )
      throw Error("Draw scaling ability binding mismatch");
    const quantityMatch = new RegExp("^/abilities/" + ai + "/quantities/(\\d+)$").exec(
        model.quantityRef,
      ),
      count = quantityMatch ? ability.quantities[Number(quantityMatch[1])] : undefined;
    const sourceQuery =
      count && "queryKey" in count
        ? ability.queries.find((query) => query.queryKey === count.queryKey)
        : null;
    if (
      !count ||
      count.kind !== "counter-count" ||
      count.counter !== model.counter ||
      !instruction.quantityKeys.includes(count.quantityKey) ||
      !sourceQuery ||
      sourceQuery.kind !== "objects" ||
      sourceQuery.selection !== "source"
    )
      throw Error("Draw scaling counter reference mismatch");
    const additions = ability.instructions
      .slice(0, ii)
      .filter(
        (item) =>
          item.operation === "put-counter" &&
          item.queryKeys.includes(sourceQuery.queryKey) &&
          item.statement.toLowerCase().includes(model.counter.toLowerCase()),
      );
    if (
      additions.length !== 1 ||
      constant(ability, additions[0].quantityKeys) !== model.countersAddedBeforeDraw
    )
      throw Error("Draw scaling increment binding mismatch");
    const reasons: string[] = [],
      obligationEvidenceIds: string[] = [],
      drawEvidenceIds = evidenceIds,
      lifePerUpkeep: number[] = [];
    let activationMana = 0,
      activationLife = 0;
    for (const cost of ability.costs) {
      if (cost.kind === "mana") {
        activationMana += cost.generic + Object.values(cost.pips).reduce((a, b) => a + b, 0);
      } else if (cost.kind === "pay-life") {
        const amount = constant(ability, [cost.amount]);
        if (amount === null) reasons.push("unquantified-activation-life");
        else activationLife += amount;
      } else if (cost.kind !== "tap-source") reasons.push("unsupported-scaling-activation-payment");
    }
    if (model.activationMana === null || model.activationMana !== activationMana)
      reasons.push("unquantified-scaling-activation-mana");
    if (ability.conditions.length) reasons.push("scaling-activation-conditions-need-state");
    if (
      ability.functionScope.kind !== "zones" ||
      !ability.functionScope.zones.includes("battlefield")
    )
      reasons.push("scaling-source-not-bound-to-battlefield");
    if (ability.instructions.some((item) => !["put-counter", "draw"].includes(item.operation)))
      reasons.push("compound-scaling-resolution-needs-state");
    if (
      !ability.queries.some(
        (query) =>
          instruction.queryKeys.includes(query.queryKey) &&
          query.kind === "players" &&
          query.players === "you",
      )
    )
      reasons.push("unquantified-draw-beneficiary");
    const limit = ability.limit as { kind?: string; count?: number } | undefined;
    if (
      limit &&
      (!["none-stated", "once-per-turn", "per-turn"].includes(limit.kind ?? "") ||
        (limit.kind === "per-turn" && (!Number.isSafeInteger(limit.count) || limit.count! < 1)))
    )
      reasons.push("scaling-use-limit-needs-state");
    const deploymentMana =
      face.hasVariableMana || !face.manaCost ? null : computeManaCostMv(face.manaCost);
    if (deploymentMana === null) reasons.push("unquantified-scaling-deployment");
    for (const [bi, raw] of card.profile.abilities.entries()) {
      const other = raw as Ability;
      if (other.origin.faceIndex !== face.faceIndex || !Array.isArray(other.instructions)) continue;
      if (other.instructions.some((item) => item.operation === "additional-cost"))
        reasons.push("source-additional-casting-payment-needs-state");
      for (const [ji, item] of other.instructions.entries()) {
        if (
          item.operation !== "lose-life" ||
          !other.quantities.some(
            (q) =>
              item.quantityKeys.includes(q.quantityKey) &&
              q.kind === "counter-count" &&
              q.counter === model.counter,
          )
        )
          continue;
        const bound = proof(input, card, other, bi);
        obligationEvidenceIds.push(...bound.evidenceIds);
        const quantity = other.quantities.filter((q) => item.quantityKeys.includes(q.quantityKey)),
          counterQueryKey =
            quantity.length === 1 && quantity[0].kind === "counter-count"
              ? quantity[0].queryKey
              : null;
        const own = other.queries.some(
          (query) =>
            item.queryKeys.includes(query.queryKey) &&
            query.kind === "players" &&
            query.players === "you",
        );
        const ownUpkeep =
          other.kind === "triggered" &&
          other.events.some(
            (event) =>
              event.kind === "step-begins" &&
              /\byour upkeep\b/i.test(event.statement) &&
              other.queries.some(
                (query) =>
                  event.queryKeys.includes(query.queryKey) &&
                  query.kind === "players" &&
                  query.players === "you",
              ),
          );
        if (
          !own ||
          !ownUpkeep ||
          other.conditions.length ||
          !counterQueryKey ||
          !other.queries.some(
            (query) =>
              query.queryKey === counterQueryKey &&
              query.kind === "objects" &&
              query.selection === "source",
          ) ||
          !new RegExp(
            "\\blose (?:1 )?life for each " +
              model.counter.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") +
              " counter\\b",
            "i",
          ).test(item.statement)
        ) {
          reasons.push("unquantified-counter-life-obligation");
          continue;
        }
        if (
          !model.upkeepObligations.some(
            (ref) =>
              ref.locator === "/abilities/" + bi + "/instructions/" + ji &&
              ref.statement === item.statement,
          )
        )
          throw Error("Draw scaling upkeep binding mismatch");
        lifePerUpkeep.push(1);
      }
    }
    const sourceHandExpense = fact.zone === "command" ? 0 : 1;
    const body: Omit<DrawScalingReference, "referenceId"> = {
      schemaVersion: "DrawScalingReference@1",
      policyVersion: "RoleEffectivenessPolicy@5",
      oracleId: fact.oracleId,
      faceIndex: face.faceIndex,
      definitionId: binding.definitionId,
      locator: model.locator,
      profileHash: card.profileHash,
      sourceInputHash,
      scope: "conditional-own-turn-use-reference-not-observed-trigger-frequency",
      status: reasons.length ? "unquantified" : "reference-evaluated",
      reasonCodes: [...new Set(reasons)].sort(),
      assumptions: [
        "source-present-ready-and-survives-each-declared-use",
        "source-cast-after-initial-upkeep-from-declared-region",
        "one-activation-per-declared-own-turn-no-extra-untaps",
        "library-has-enough-cards-and-no-draw-or-life-replacement",
        "reference-budgets-are-not-observed-game-resources",
      ],
      counter: model.counter,
      initialCounters: p.initialCounters,
      declaredOwnTurnUses: p.ownTurnUses,
      completedUses: 0,
      activationMana: model.activationMana,
      deploymentMana,
      totalManaPaid: 0,
      availableMana: p.availableMana,
      availableLife: p.availableLife,
      lifeRemaining: p.availableLife,
      upkeepLifeLost: 0,
      activationLifePaid: 0,
      draws: [],
      firstResolutionHandNet: null,
      totalHandNet: null,
      meanReferenceHandNet: null,
      lifeReferenceFactor: null,
      pendingNextUpkeepLifeLoss: null,
      unconditionalExpectedCards: null,
      sourceHandExpense,
      drawEvidenceIds,
      obligationEvidenceIds: [...new Set(obligationEvidenceIds)].sort(),
      uses: [],
    };
    if (!reasons.length) {
      let counters = p.initialCounters,
        remainingMana = p.availableMana,
        life = p.availableLife;
      if (deploymentMana! > remainingMana) {
        body.status = "known-unavailable";
        body.reasonCodes.push("reference-source-mana-unavailable");
      } else {
        remainingMana -= deploymentMana!;
        body.totalManaPaid = deploymentMana!;
        for (let ownTurnIndex = 0; ownTurnIndex < p.ownTurnUses; ownTurnIndex++) {
          const upkeep = ownTurnIndex ? counters * lifePerUpkeep.length : 0;
          life -= upkeep;
          body.upkeepLifeLost += upkeep;
          if (life <= 0) {
            body.reasonCodes.push("reference-upkeep-life-exhausted");
            break;
          }
          if (activationMana > remainingMana || activationLife >= life) {
            body.reasonCodes.push("reference-activation-payment-boundary");
            break;
          }
          const lifeBefore = life,
            countersBefore = counters;
          remainingMana -= activationMana;
          life -= activationLife;
          body.activationLifePaid += activationLife;
          body.totalManaPaid += activationMana;
          counters += model.countersAddedBeforeDraw;
          body.draws.push(counters);
          body.uses.push({
            ownTurnIndex,
            countersBefore,
            countersAfter: counters,
            drawn: counters,
            handExpense: body.completedUses ? 0 : sourceHandExpense,
            lifeBefore,
            lifeAfter: life,
            manaPaid: activationMana,
          });
          body.completedUses++;
        }
        body.lifeRemaining = life;
        body.pendingNextUpkeepLifeLoss = counters * lifePerUpkeep.length;
        if (!body.completedUses) body.status = "known-unavailable";
      }
      body.firstResolutionHandNet = body.draws.length ? body.draws[0] - sourceHandExpense : 0;
      body.totalHandNet =
        body.draws.reduce((a, b) => a + b, 0) - (body.completedUses ? sourceHandExpense : 0);
      body.meanReferenceHandNet = Math.max(0, body.totalHandNet) / p.ownTurnUses;
      body.lifeReferenceFactor = p.availableLife
        ? Math.max(0, body.lifeRemaining) / p.availableLife
        : 0;
    }
    return { ...body, referenceId: "draw-scaling-reference:" + hash(body) };
  });
}
