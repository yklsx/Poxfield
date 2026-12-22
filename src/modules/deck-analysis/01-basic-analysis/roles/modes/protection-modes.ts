import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import type { SelectorAst } from "@/modules/data-foundation/semantics/selector-evaluator";
import type { BasicAnalysisHandoffV7 } from "../../basic-v2";
import { computeManaCostMv } from "../../mana-v2";
import {
  ROLE_EFFECTIVENESS_POLICY as policy,
  evaluateRoleUnits,
} from "../role-effectiveness-policy";

type Inputs = Pick<BasicAnalysisHandoffV7, "cardFacts" | "intrinsicCapabilities">;
type Ability = Inputs["intrinsicCapabilities"]["cards"][number]["profile"]["abilities"][number];
type Declaration = Extract<Ability, { conditions: unknown }>;
type Instruction = Declaration["instructions"][number];
type Query = Declaration["queries"][number];
type Kind =
  | "hexproof"
  | "shroud"
  | "indestructible"
  | "protection"
  | "phasing"
  | "life-total-lock"
  | "redirection";
type Scope = keyof typeof policy.protection.scope;
type Threat = keyof typeof policy.protection.threats;
type Effect = {
  kind: Kind;
  scope: Scope;
  locator: string;
  queryPointer: string | null;
  evidenceIds: string[];
  statement: string;
  selector: SelectorAst | null;
  beneficiaryQualifier: string | null;
  duration: string;
  expiresAt:
    "end-of-turn" | "controller-next-turn" | "next-untap-step" | "while-present" | "rule-defined";
  inhibitsControllerTargeting: boolean;
};
export type ProtectionMode = {
  modeId: string;
  oracleId: string;
  faceIndex: number;
  definitionId: string;
  locator: string;
  profileHash: string;
  instructionLocators: string[];
  evidenceIds: string[];
  exclusiveGroup: string;
  channel: "protection";
  paymentKind: "printed" | "activation" | "trigger" | "static";
  contributionOwner: "deck-protection" | "source-only-diagnostic";
  effects: Effect[];
  coveredThreats: Threat[];
  requiredContext: string[];
  setupAssumptions: string[];
  conditionStatements: string[];
  unsupportedReasons: string[];
  alternativePaymentRefs: Array<{
    definitionId: string;
    pointer: string;
    evidenceIds: string[];
    conditions: string[];
  }>;
  activationPayments: Array<{ mana: number; life: number; manaSymbols: string[] }>;
  delivery: {
    kind: "spell" | "activation" | "trigger" | "attached-static" | "source-static";
    deploymentMana: number | null;
    activationMana: number | null;
    transferMana: number | null;
    transferTiming: string | null;
    transferDefinitionId: string | null;
  };
  mana: number | null;
  instant: boolean;
  repeatable: boolean;
  canBeUsedInResponse: boolean;
  protectsWhilePresent: boolean;
  scopeFactor: number;
  qualityFactor: number | null;
  baseEffectiveness: number | null;
};
const p = policy.protection;
function kind(instruction: Instruction): Kind | null {
  const operation = String(instruction.operation);
  if (operation === "phase-out") return "phasing";
  if (
    ["change-target", "choice"].includes(operation) &&
    /\b(?:change|choose new) (?:a |the )?targets?\b/i.test(instruction.statement)
  )
    return "redirection";
  if (
    operation === "continuous-rule-modification" &&
    /\byour life total (?:can't|cannot) change\b/i.test(instruction.statement)
  )
    return "life-total-lock";
  if (
    ![
      "grant-keyword",
      "keyword",
      "change-characteristics",
      "continuous-rule-modification",
    ].includes(operation)
  )
    return null;
  if (
    "keyword" in instruction &&
    ["hexproof", "shroud", "indestructible", "protection"].includes(String(instruction.keyword))
  )
    return instruction.keyword as Kind;
  return (
    (/\b(?:gain|gains|has|have) (hexproof|shroud|indestructible|protection)\b/i
      .exec(instruction.statement)?.[1]
      .toLowerCase() as Kind) ?? null
  );
}
function scope(query: Query | undefined, ownKeyword: boolean, linkedEquipment = false): Scope {
  if (!query) return ownKeyword ? "source-permanent" : "unresolved";
  if (query.kind === "players") return query.players === "you" ? "player" : "unresolved";
  if (query.location.kind === "zone" && query.location.zone === "stack") return "stack-object";
  if (query.location.kind !== "zone" || query.location.zone !== "battlefield") return "unresolved";
  if (query.selection === "source") return "source-permanent";
  if (query.selection === "enchanted-object") return "attached-permanent";
  if (
    linkedEquipment &&
    query.selection === "referenced-object" &&
    /^equipped creature\.?$/i.test(query.qualifier ?? "") &&
    query.objects.anyOf.length === 1 &&
    query.objects.anyOf[0].allOf.some(
      (p) => p.kind === "source-relation" && p.value === "linked-object",
    ) &&
    query.objects.anyOf[0].allOf.some(
      (p) => p.kind === "card-type" && p.operator === "is" && p.value === "Creature",
    ) &&
    query.objects.anyOf[0].allOf.every(
      (p) =>
        (p.kind === "source-relation" && p.value === "linked-object") ||
        (p.kind === "card-type" && p.operator === "is" && p.value === "Creature"),
    )
  )
    return "attached-permanent";
  if (query.selection === "target")
    return ["opponent", "each-opponent", "target-opponent"].includes(query.perspective)
      ? "unresolved"
      : "single-permanent";
  if (
    query.selection === "all" &&
    query.perspective === "you" &&
    query.relation === "controlled-by"
  ) {
    // Printed subtype, color, source exclusion, tapped state and other filters
    // need a beneficiary state. Their existence never establishes a full board.
    const branches = query.objects.anyOf;
    if (branches.length !== 1 || !branches[0].allOf.length) return "restricted-permanents";
    const predicates = branches[0].allOf;
    const creatures = predicates.some(
      (predicate) =>
        predicate.kind === "card-type" &&
        predicate.operator === "is" &&
        predicate.value === "Creature",
    );
    if (
      predicates.some(
        (predicate) =>
          !(
            predicate.kind === "any-object" ||
            (predicate.kind === "object-kind" && predicate.value === "permanent") ||
            (creatures &&
              predicate.kind === "card-type" &&
              predicate.operator === "is" &&
              predicate.value === "Creature")
          ),
      )
    )
      return "restricted-permanents";
    if (
      query.qualifier &&
      !(
        creatures ? /^(?:all )?creatures you control\.?$/i : /^(?:all )?permanents you control\.?$/i
      ).test(query.qualifier.trim())
    )
      return "restricted-permanents";
    return creatures ? "team-creatures" : "team-permanents";
  }
  return "unresolved";
}
function fixedMana(ability: Declaration): number | null {
  if (ability.kind !== "activated") return 0;
  let value = 0;
  for (const cost of ability.costs) {
    if (cost.kind === "mana")
      value += cost.generic + Object.values(cost.pips).reduce((sum, n) => sum + n, 0);
    else if (cost.kind !== "tap-source") return null;
  }
  return value;
}
function paymentAlternatives(ability: Declaration): ProtectionMode["activationPayments"] {
  if (ability.kind !== "activated") return [];
  let values: ProtectionMode["activationPayments"] = [{ mana: 0, life: 0, manaSymbols: [] }];
  const costs: ReadonlyArray<{
    kind: string;
    generic?: number;
    pips?: Record<string, number>;
    hybridSymbols?: readonly string[];
  }> = ability.costs;
  for (const cost of costs) {
    if (cost.kind === "tap-source") continue;
    if (cost.kind !== "mana" && cost.kind !== "hybrid-mana") return [];
    if (
      cost.generic === undefined ||
      !cost.pips ||
      !Number.isSafeInteger(cost.generic) ||
      cost.generic < 0 ||
      Object.values(cost.pips).some((value) => !Number.isSafeInteger(value) || value < 0)
    )
      return [];
    const base = cost.generic + Object.values(cost.pips).reduce((sum, n) => sum + n, 0);
    const symbols = [
      ...(cost.generic ? ["{" + cost.generic + "}"] : []),
      ...Object.entries(cost.pips).flatMap(([color, count]) =>
        Array.from({ length: count }, () => "{" + color + "}"),
      ),
    ];
    values = values.map((value) => ({
      mana: value.mana + base,
      life: value.life,
      manaSymbols: [...value.manaSymbols, ...symbols],
    }));
    if (cost.kind === "hybrid-mana") {
      if (!cost.hybridSymbols) return [];
      for (const symbol of cost.hybridSymbols) {
        const choices = /^\{([WUBRGC2])\/([WUBRGCP])\}$/.exec(symbol);
        if (!choices) return [];
        const alternatives = [choices[1], choices[2]].map((term) =>
          term === "P"
            ? { mana: 0, life: 2, manaSymbols: [] as string[] }
            : { mana: term === "2" ? 2 : 1, life: 0, manaSymbols: ["{" + term + "}"] },
        );
        values = values.flatMap((value) =>
          alternatives.map((choice) => ({
            mana: value.mana + choice.mana,
            life: value.life + choice.life,
            manaSymbols: [...value.manaSymbols, ...choice.manaSymbols],
          })),
        );
        if (values.length > p.maximumPaymentAlternatives)
          throw new Error("Protection payment alternative budget exceeded");
      }
    }
  }
  return values;
}
function covered(effect: Effect): Threat[] {
  if (effect.kind === "redirection") return [];
  if (effect.scope === "player") {
    if (effect.kind === "life-total-lock") return ["player-life-loss"];
    if (effect.kind === "protection") return ["player-targeting", "player-damage"];
    if (effect.kind === "hexproof" || effect.kind === "shroud") return ["player-targeting"];
    return [];
  }
  if (effect.kind === "phasing")
    return [
      "targeted-destroy",
      "untargeted-destroy",
      "lethal-damage",
      "targeted-exile",
      "targeted-bounce",
      "targeted-toughness-reduction",
      "untargeted-exile",
      "untargeted-bounce",
      "untargeted-toughness-reduction",
      "sacrifice",
    ];
  if (effect.kind === "indestructible")
    return ["targeted-destroy", "untargeted-destroy", "lethal-damage"];
  if (effect.kind === "hexproof" || effect.kind === "shroud" || effect.kind === "protection") {
    return [
      "targeted-destroy",
      "targeted-exile",
      "targeted-bounce",
      "targeted-toughness-reduction",
      ...(effect.kind === "protection" ? ["lethal-damage" as const] : []),
    ];
  }
  return [];
}

/** Potential uses of source-bound protection; threat weights are structural
 * policy comparisons, not opponent frequencies or survival probabilities. */
export const PROTECTION_ATTACHMENT_PROJECTION_POLICY = Object.freeze({
  version: "ProtectionAttachmentProjectionPolicy@1",
  scope: "source-bound-equipment-linked-creature-query",
  reference:
    "referenced-object-with-linked-object-creature-selector-and-equipped-creature-qualifier",
  ownership: "attached-physical-beneficiary-requires-current-state",
  cost: "preserve-bound-equip-cost-and-sorcery-timing",
});
export function projectProtectionModes(basic: Inputs): ProtectionMode[] {
  return projectModes(basic, false);
}
export function projectProtectionModesV2(basic: Inputs): ProtectionMode[] {
  return projectModes(basic, true);
}
function projectModes(basic: Inputs, linkedEquipment: boolean): ProtectionMode[] {
  const modes: ProtectionMode[] = [];
  for (const card of basic.intrinsicCapabilities.cards) {
    const fact = basic.cardFacts.find((fact) => fact.oracleId === card.oracleId);
    if (!fact || card.profile.oracleId !== fact.oracleId)
      throw new Error("Protection Oracle identity mismatch");
    for (const [ai, original] of card.profile.abilities.entries()) {
      if (!("conditions" in original)) continue;
      const ability = original as Declaration;
      const candidates = ability.instructions.flatMap((instruction, ii) => {
        const effectKind = kind(instruction);
        if (!effectKind) return [];
        const queries = ability.queries.flatMap((query, qi) => {
          if (!instruction.queryKeys.includes(query.queryKey)) return [];
          if (
            query.kind === "players" &&
            effectKind !== "life-total-lock" &&
            !/\b(?:you|target player) (?:gain|gains|have|has)\b/i.test(instruction.statement)
          )
            return [];
          return [{ query, qi }];
        });
        return (queries.length ? queries : [{ query: undefined, qi: -1 }]).map(({ query, qi }) => ({
          instruction,
          ii,
          query,
          qi,
          effectKind,
        }));
      });
      if (!candidates.length) continue;
      if (hash(card.profile) !== card.profileHash)
        throw new Error("Protection profile hash mismatch");
      const pointer = "/abilities/" + ai;
      const binding = card.abilities.find(
        (binding) => binding.pointer === pointer && binding.key === ability.abilityKey,
      );
      if (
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
        throw new Error("Unbound protection definition");
      const face = fact.faces.find((face) => face.faceIndex === ability.origin.faceIndex);
      if (!face) throw new Error("Missing protection source face");
      const evidenceIds = ability.origin.lineIndexes.map((index) => {
        const line = face.abilityLines.find((line) => line.lineIndex === index);
        if (!line) throw new Error("Missing protection evidence");
        return line.evidence.evidenceId;
      });
      const effects: Effect[] = candidates.map(({ instruction, ii, query, qi, effectKind }) => ({
        kind: effectKind,
        scope: scope(
          query,
          original.kind === "static" && String(instruction.operation) === "keyword",
          linkedEquipment && face.subtypes.includes("Equipment"),
        ),
        locator: pointer + "/instructions/" + ii,
        queryPointer: qi < 0 ? null : pointer + "/queries/" + qi,
        evidenceIds,
        statement: instruction.statement,
        selector: query?.kind === "objects" ? (query.objects as SelectorAst) : null,
        beneficiaryQualifier: query?.kind === "objects" ? query.qualifier : null,
        duration: instruction.duration,
        expiresAt: /\buntil your next turn\b/i.test(instruction.statement)
          ? "controller-next-turn"
          : effectKind === "phasing" && !/\buntil\b|\bfor as long as\b/i.test(instruction.statement)
            ? "next-untap-step"
            : instruction.duration === "end-of-turn"
              ? "end-of-turn"
              : /while-source/.test(instruction.duration)
                ? "while-present"
                : "rule-defined",
        inhibitsControllerTargeting: effectKind === "shroud",
      }));
      const requiredContext: string[] = [],
        unsupportedReasons: string[] = [],
        setupAssumptions: string[] = [];
      if (effects.some((effect) => effect.kind === "redirection")) {
        requiredContext.push("legal-new-target");
        unsupportedReasons.push("redirection-requires-legal-target");
      }
      if (
        effects.some(
          (effect) =>
            (effect.kind === "protection" && !/\bfrom everything\b/i.test(effect.statement)) ||
            (effect.kind === "hexproof" && /\bhexproof from\b/i.test(effect.statement)),
        )
      ) {
        requiredContext.push("matching-source-qualities");
        unsupportedReasons.push("protection-qualities-require-state");
      }
      if (effects.some((effect) => effect.scope === "unresolved"))
        unsupportedReasons.push("unresolved-protection-beneficiary");
      if (effects.some((effect) => effect.scope === "restricted-permanents")) {
        requiredContext.push("matching-beneficiary-state");
        unsupportedReasons.push("restricted-protection-beneficiary-requires-context");
      }
      const alternativePaymentRefs: ProtectionMode["alternativePaymentRefs"] = [];
      for (const [pi, payment] of card.profile.abilities.entries()) {
        if (
          payment.origin.faceIndex !== face.faceIndex ||
          !("conditions" in payment) ||
          !payment.instructions.some(
            (instruction) => String(instruction.operation) === "alternative-cost",
          )
        )
          continue;
        const paymentPointer = "/abilities/" + pi;
        const reference = card.abilities.find(
          (binding) => binding.pointer === paymentPointer && binding.key === payment.abilityKey,
        );
        if (
          !reference ||
          reference.definitionId !==
            "intrinsic:" +
              hash({
                semanticKey: card.semanticKey,
                profileHash: card.profileHash,
                key: reference.key,
                pointer: reference.pointer,
              })
        )
          throw new Error("Unbound protection payment definition");
        const costEvidence = payment.origin.lineIndexes.map((index) => {
          const line = face.abilityLines.find((line) => line.lineIndex === index);
          if (!line) throw new Error("Missing protection payment evidence");
          return line.evidence.evidenceId;
        });
        alternativePaymentRefs.push({
          definitionId: reference.definitionId,
          pointer: paymentPointer,
          evidenceIds: costEvidence,
          conditions: payment.conditions.map((condition) => condition.statement),
        });
      }
      const contributionOwner = effects.every((effect) => effect.scope === "source-permanent")
        ? "source-only-diagnostic"
        : "deck-protection";
      const deploymentMana =
        face.manaCost && !face.hasVariableMana ? computeManaCostMv(face.manaCost) : null;
      const activationMana = fixedMana(ability);
      let transferMana: number | null = null,
        transferTiming: string | null = null,
        transferDefinitionId: string | null = null;
      const attached = effects.some((effect) => effect.scope === "attached-permanent");
      if (attached && face.subtypes.includes("Equipment")) {
        const transferIndex = card.profile.abilities.findIndex(
          (entry) =>
            entry.kind === "activated" &&
            "conditions" in entry &&
            entry.origin.faceIndex === face.faceIndex &&
            entry.instructions.some((instruction) => String(instruction.operation) === "attach"),
        );
        const transfer = card.profile.abilities[transferIndex];
        if (!transfer || !("conditions" in transfer) || transfer.kind !== "activated")
          unsupportedReasons.push("missing-attachment-mode");
        else {
          transferMana = fixedMana(transfer);
          transferTiming = transfer.activationTiming;
          const transferBinding = card.abilities.find(
            (entry) =>
              entry.pointer === "/abilities/" + transferIndex && entry.key === transfer.abilityKey,
          );
          if (
            !transferBinding ||
            transferBinding.definitionId !==
              "intrinsic:" +
                hash({
                  semanticKey: card.semanticKey,
                  profileHash: card.profileHash,
                  key: transferBinding.key,
                  pointer: transferBinding.pointer,
                })
          )
            throw new Error("Invalid attachment cost binding");
          transferDefinitionId = transferBinding.definitionId;
          if (transferMana === null || !transferDefinitionId)
            unsupportedReasons.push("unquantified-attachment-cost");
          if (transfer.conditions.length) unsupportedReasons.push("conditional-attachment-mode");
        }
        setupAssumptions.push("attachment-established");
      }
      if (ability.kind === "triggered") {
        setupAssumptions.push("trigger-resolved-as-printed");
        if (ability.conditions.some((condition) => /\byou cast\b/i.test(condition.statement)))
          setupAssumptions.push("source-was-cast");
      }
      const simpleCastCondition =
        ability.kind === "triggered" &&
        ability.conditions.every((condition) => /\byou cast\b/i.test(condition.statement));
      if (ability.conditions.length && !simpleCastCondition)
        unsupportedReasons.push("protection-condition-requires-state");
      const mana =
        deploymentMana === null ||
        activationMana === null ||
        (attached && face.subtypes.includes("Equipment") && transferMana === null)
          ? null
          : deploymentMana + activationMana + (transferMana ?? 0);
      if (mana === null) unsupportedReasons.push("unquantified-protection-payment");
      const instant =
        ability.kind === "spell"
          ? face.cardTypes.includes("Instant") || fact.keywords.includes("Flash")
          : ability.kind === "activated"
            ? ability.activationTiming === "priority"
            : false;
      const repeatable =
        ability.kind === "static" ||
        (ability.kind === "activated" && ability.limit.kind === "none-stated");
      const scopes = [...new Set(effects.map((effect) => effect.scope))];
      let quality = 0;
      const threats: Threat[] = [];
      for (const beneficiary of scopes) {
        const coveredHere = [
          ...new Set(effects.filter((effect) => effect.scope === beneficiary).flatMap(covered)),
        ];
        threats.push(...coveredHere);
        quality +=
          (p.scope[beneficiary] * coveredHere.reduce((sum, threat) => sum + p.threats[threat], 0)) /
          p.referenceCoverageWeight;
      }
      const mode: ProtectionMode = {
        modeId:
          "protection-mode:" +
          hash({
            oracleId: card.oracleId,
            profileHash: card.profileHash,
            definitionId: binding.definitionId,
          }),
        oracleId: card.oracleId,
        faceIndex: face.faceIndex,
        definitionId: binding.definitionId,
        locator: effects[0].locator,
        profileHash: card.profileHash,
        instructionLocators: [...new Set(effects.map((effect) => effect.locator))],
        evidenceIds,
        exclusiveGroup: card.oracleId + ":" + (ability.kind === "spell" ? "cast" : pointer),
        channel: "protection",
        paymentKind:
          ability.kind === "spell"
            ? "printed"
            : ability.kind === "activated"
              ? "activation"
              : ability.kind === "triggered"
                ? "trigger"
                : "static",
        contributionOwner,
        effects,
        coveredThreats: [...new Set(threats)].sort(),
        requiredContext,
        setupAssumptions,
        conditionStatements: ability.conditions.map((condition) => condition.statement),
        alternativePaymentRefs,
        activationPayments: paymentAlternatives(ability),
        unsupportedReasons: [...new Set(unsupportedReasons)].sort(),
        delivery: {
          kind: attached
            ? "attached-static"
            : ability.kind === "static"
              ? "source-static"
              : ability.kind === "activated"
                ? "activation"
                : ability.kind === "triggered"
                  ? "trigger"
                  : "spell",
          deploymentMana,
          activationMana,
          transferMana,
          transferTiming,
          transferDefinitionId,
        },
        mana,
        instant,
        repeatable,
        canBeUsedInResponse: instant,
        protectsWhilePresent: ability.kind === "static",
        scopeFactor: 1,
        qualityFactor: unsupportedReasons.length ? null : quality,
        baseEffectiveness:
          unsupportedReasons.length || mana === null
            ? null
            : evaluateRoleUnits("protection", { mana, scope: 1, quality, instant, repeatable }),
      };
      modes.push(mode);
    }
  }
  return modes;
}
