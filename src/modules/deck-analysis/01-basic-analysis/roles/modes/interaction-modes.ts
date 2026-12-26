import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import type {
  SelectorAst,
  SelectorPredicate,
} from "@/modules/data-foundation/semantics/selector-evaluator";
import type { BasicAnalysisHandoffV7 } from "../../basic-v2";
import { computeManaCostMv } from "../../mana-v2";
import {
  ROLE_EFFECTIVENESS_POLICY as policy,
  ROLE_EFFECTIVENESS_V4_POLICY as conditionalPolicy,
  evaluateRoleUnits,
} from "../role-effectiveness-policy";

type Inputs = Pick<BasicAnalysisHandoffV7, "cardFacts" | "intrinsicCapabilities">;
type Ability = Inputs["intrinsicCapabilities"]["cards"][number]["profile"]["abilities"][number];
type Declaration = Extract<Ability, { conditions: unknown }>;
type Instruction = Declaration["instructions"][number];
type Query = Declaration["queries"][number];
type Fact = Inputs["cardFacts"][number];
type Disposition =
  | "destroy"
  | "exile"
  | "bounce"
  | "library"
  | "damage"
  | "toughness-reduction"
  | "tap"
  | "sacrifice"
  | "ability-loss";
type CompensationKind = keyof typeof policy.removal.compensation;
export type RemovalEffect = {
  locator: string;
  statement: string;
  disposition: Disposition;
  amount: number | null;
  selection: string;
  controllers: "opponents-only" | "you-only" | "any" | "unresolved";
  zones: string[];
  coveredCardTypes: string[];
  restrictions: SelectorPredicate[];
  qualifier: string | null;
  selector: SelectorAst;
  queryPointer: string;
  queryKey: string;
  duration: string;
  chooser: "effect-controller" | "affected-player" | "not-applicable" | "unresolved";
};
export type InteractionMode = {
  conditionalRemovalReference?: {
    schemaVersion: "ConditionalRemovalReference@1";
    policyVersion: "RoleEffectivenessPolicy@4";
    scope: "declared-cost-and-threshold-not-observed-board";
    sourceModeId: string;
    chosenSymbol: string;
    chosenValue: number;
    availableLife: number;
    availableMana: number;
    lifePaid: number;
    lifeAfterPayment: number;
    manaPaid: number;
    status: "reference-evaluated" | "known-unavailable";
    quantityBindings: Array<{
      definitionId: string;
      quantityRef: string;
      instructionRef: string;
      value: number;
    }>;
    paymentEvidenceIds: string[];
    assumptions: string[];
  };
  modeId: string;
  oracleId: string;
  faceIndex: number;
  definitionId: string;
  locator: string;
  instructionLocators: string[];
  evidenceIds: string[];
  paymentEvidenceIds: string[];
  profileHash: string;
  ruleNumbers: string[];
  exclusiveGroup: string;
  channel: "spot-removal" | "board-wipe" | "stax";
  paymentKind: "printed" | "overload" | "activation" | "trigger";
  mana: number | null;
  instant: boolean;
  repeatable: boolean;
  effects: RemovalEffect[];
  explicitlyAsymmetric: boolean;
  compensation: Array<{
    kind: CompensationKind;
    beneficiary: "target-controller" | "target-owner";
    locator: string;
    statement: string;
    evidenceIds: string[];
  }>;
  additionalCosts: Array<{ locator: string; statement: string; evidenceIds: string[] }>;
  conditionStatements: string[];
  linkedReturnRefs: Array<{
    definitionId: string;
    locator: string;
    evidenceIds: string[];
    statement: string;
  }>;
  unsupportedReasons: string[];
  scopeFactor: number;
  qualityFactor: number | null;
  baseEffectiveness: number | null;
};
const p = policy.removal,
  types = Object.keys(p.typeBreadth);
const zones = (query: Query) =>
  query.kind !== "objects"
    ? []
    : query.location.kind === "zone"
      ? [query.location.zone]
      : query.location.kind === "zones"
        ? query.location.zones
        : [];
function controllers(query: Query): RemovalEffect["controllers"] {
  if (query.kind !== "objects") return "unresolved";
  if (
    (["opponent", "each-opponent", "target-opponent"].includes(query.perspective) &&
      query.relation !== "not-controlled-by") ||
    (query.perspective === "you" && query.relation === "not-controlled-by")
  )
    return "opponents-only";
  if (query.perspective === "you" && query.relation === "controlled-by") return "you-only";
  return query.perspective === "any" ? "any" : "unresolved";
}
function disposition(instruction: Instruction): Disposition | null {
  const operation = String(instruction.operation),
    text = instruction.statement;
  if (operation === "destroy") return "destroy";
  if (operation === "deal-damage") return "damage";
  if (operation === "sacrifice") return "sacrifice";
  if (operation === "tap") return "tap";
  if (operation === "modify-power-toughness" && /\bgets? -[^.\n]*\//i.test(text))
    return "toughness-reduction";
  if (operation === "lose-abilities" || operation === "remove-abilities") return "ability-loss";
  if (!["move-zone", "exile-linked"].includes(operation)) return null;
  if (/\bexile\b/i.test(text)) return "exile";
  if (/\breturn\b[^.\n]*\bhand\b/i.test(text)) return "bounce";
  return /\b(?:put|shuffle|move)\b[^.\n]*\blibrary\b/i.test(text) ? "library" : null;
}
/** Category breadth is a policy factor, not an observed board or target distribution. */
function breadth(selector: SelectorAst) {
  const categories = new Set<string>(),
    restrictions: SelectorPredicate[] = [];
  for (const branch of selector.anyOf) {
    const positive = branch.allOf.filter(
      (a) => a.kind === "card-type" && (a.operator ?? "is") === "is",
    );
    const excluded = new Set(
      branch.allOf
        .filter((a) => a.kind === "card-type" && a.operator === "is-not")
        .map((a) => String(a.value)),
    );
    for (const type of positive.length ? positive.map((a) => String(a.value)) : types)
      if (types.includes(type) && !excluded.has(type)) categories.add(type);
    restrictions.push(
      ...branch.allOf.filter((a) => !["object-kind", "card-type", "any-object"].includes(a.kind)),
    );
    if (positive.length > 1)
      restrictions.push({ kind: "multiple-required-card-types", value: positive.length });
  }
  return { coveredCardTypes: [...categories].sort(), restrictions };
}
function amount(ability: Declaration, instruction: Instruction) {
  const values = ability.quantities.filter((q) => instruction.quantityKeys.includes(q.quantityKey));
  return values.length === 1 && values[0].kind === "constant" ? values[0].value : null;
}
function effectsFor(
  ability: Declaration,
  instruction: Instruction,
  ii: number,
  pointer: string,
): RemovalEffect[] {
  const kind = disposition(instruction);
  if (!kind) return [];
  return ability.queries.flatMap((query, qi) => {
    if (!instruction.queryKeys.includes(query.queryKey) || query.kind !== "objects") return [];
    const targetZones = zones(query),
      owner = controllers(query);
    if (
      !targetZones.includes("battlefield") &&
      !(kind === "exile" && targetZones.includes("graveyard") && query.selection === "all")
    )
      return [];
    if (owner === "you-only" || ["source", "created-object"].includes(query.selection)) return [];
    if (
      !query.objects.anyOf.length ||
      query.objects.anyOf.every((branch) =>
        branch.allOf.some((a) => a.kind === "source-relation" && a.value === "source"),
      )
    )
      return [];
    return [
      {
        locator: pointer + "/instructions/" + ii,
        statement: instruction.statement,
        disposition: kind,
        amount: amount(ability, instruction),
        selection: query.selection,
        controllers: owner,
        zones: targetZones,
        ...breadth(query.objects as SelectorAst),
        qualifier: query.qualifier ?? null,
        selector: query.objects as SelectorAst,
        queryPointer: pointer + "/queries/" + qi,
        queryKey: query.queryKey,
        duration: instruction.duration,
        chooser:
          kind !== "sacrifice"
            ? ("not-applicable" as const)
            : query.selection === "target"
              ? ("effect-controller" as const)
              : /\b(?:each|target) (?:opponent|player)\b[^.\n]*\bsacrifices?\b/i.test(
                    instruction.statement,
                  )
                ? ("affected-player" as const)
                : ("unresolved" as const),
      },
    ];
  });
}
function selections(ability: Declaration, effects: RemovalEffect[]) {
  const choice = ability.instructions.find((i) => String(i.operation) === "choice");
  if (!choice) return { groups: [effects], unsupported: false };
  const keys = [...new Set(effects.map((effect) => effect.locator))];
  if (keys.length > p.maximumModeOptions)
    throw new Error("Interaction mode option budget exceeded");
  const n = amount(ability, choice),
    anyNumber = /\bchoose one or more\b/i.test(choice.statement);
  if (
    (!anyNumber && (n === null || !Number.isInteger(n) || n < 1 || n > keys.length)) ||
    /\bsame mode\b|\bmore than once\b/i.test(choice.statement)
  )
    return { groups: [effects], unsupported: true };
  const groups: RemovalEffect[][] = [];
  for (let mask = 1; mask < 1 << keys.length; mask++) {
    const chosen = keys.filter((_, index) => mask & (1 << index));
    if (!anyNumber && chosen.length !== n) continue;
    if (groups.length >= p.maximumModeCombinations)
      throw new Error("Interaction mode combination budget exceeded");
    groups.push(effects.filter((effect) => chosen.includes(effect.locator)));
  }
  return { groups, unsupported: false };
}
function activation(ability: Declaration) {
  if (ability.kind !== "activated") return { mana: 0, repeatable: false };
  let mana = 0,
    repeatable = true;
  for (const cost of ability.costs) {
    if (cost.kind === "mana")
      mana += cost.generic + Object.values(cost.pips).reduce((sum, n) => sum + n, 0);
    else if (cost.kind !== "tap-source") {
      repeatable = false;
      if (
        ![
          "sacrifice-source",
          "sacrifice",
          "discard",
          "exile",
          "pay-life",
          "loyalty",
          "remove-counters",
        ].includes(cost.kind)
      )
        return { mana: null, repeatable };
    }
  }
  return { mana, repeatable };
}
function evidence(fact: Fact, ability: Ability) {
  const face = fact.faces.find((face) => face.faceIndex === ability.origin.faceIndex);
  if (!face || !ability.origin.lineIndexes.length) throw new Error("Unbound interaction face");
  return ability.origin.lineIndexes.map((index) => {
    const line = face.abilityLines.find((line) => line.lineIndex === index);
    if (!line) throw new Error("Missing interaction evidence line");
    return line.evidence.evidenceId;
  });
}
function compensation(
  ability: Declaration,
  effects: RemovalEffect[],
  pointer: string,
  evidenceIds: string[],
) {
  const targetKeys = new Set(effects.map((effect) => effect.queryKey));
  const result: InteractionMode["compensation"] = [];
  ability.instructions.forEach((instruction, index) => {
    const operation = String(instruction.operation),
      recipients = ability.queries.filter((q) => instruction.queryKeys.includes(q.queryKey));
    const owner = recipients.some(
      (q) =>
        (q.kind === "players" && String(q.players) === "object-owner") ||
        (q.kind === "objects" && String(q.perspective) === "object-owner"),
    );
    const linked =
      recipients.some(
        (q) =>
          (q.kind === "players" && q.players === "target-controller") ||
          (q.kind === "objects" && q.perspective === "target-controller"),
      ) ||
      (recipients.some((q) => targetKeys.has(q.queryKey)) &&
        /\bcontroller\b/i.test(instruction.statement)) ||
      owner;
    if (!linked) return;
    let kind: CompensationKind | null =
      operation === "gain-life"
        ? "life"
        : operation === "create-token"
          ? "token"
          : operation === "draw"
            ? "card"
            : null;
    if (
      operation === "search" &&
      recipients.some(
        (q) =>
          q.kind === "objects" &&
          zones(q).includes("library") &&
          q.objects.anyOf.some((branch) =>
            branch.allOf.some(
              (a) => a.kind === "card-type" && a.value === "Land" && (a.operator ?? "is") === "is",
            ),
          ),
      )
    )
      kind = "land";
    if (
      operation === "move-zone" &&
      /\bonto the battlefield\b/i.test(instruction.statement) &&
      recipients.some((q) => q.kind === "objects" && zones(q).includes("library")) &&
      ability.instructions
        .slice(0, index)
        .some((earlier) => String(earlier.operation) === "reveal-top-card")
    )
      kind = "randomPermanent";
    if (kind)
      result.push({
        kind,
        beneficiary: owner ? "target-owner" : "target-controller",
        locator: pointer + "/instructions/" + index,
        statement: instruction.statement,
        evidenceIds,
      });
  });
  return result;
}
/** Prove full nonnegative integer MV coverage, including complementary modal
 * ranges. Other predicates remain restrictions; they are never erased by samples. */
function fullCategoryCoverage(effects: RemovalEffect[], type: string) {
  const intervals: Array<[number, number]> = [];
  for (const effect of effects)
    for (const branch of effect.selector.anyOf) {
      let low = 0,
        high = Infinity,
        supported = true;
      const positiveTypes = branch.allOf.filter(
        (a) => a.kind === "card-type" && (a.operator ?? "is") === "is",
      );
      if (positiveTypes.some((a) => a.value !== type)) continue;
      for (const predicate of branch.allOf) {
        if (predicate.kind === "object-kind" || predicate.kind === "any-object") continue;
        if (predicate.kind === "card-type") {
          if (predicate.operator === "is-not" && predicate.value === type) supported = false;
          continue;
        }
        if (
          predicate.kind !== "numeric" ||
          predicate.field !== "mana-value" ||
          typeof predicate.value !== "number" ||
          !Number.isSafeInteger(predicate.value)
        ) {
          supported = false;
          break;
        }
        const n = predicate.value;
        if (predicate.comparison === "eq") {
          low = Math.max(low, n);
          high = Math.min(high, n);
        } else if (predicate.comparison === "lt") high = Math.min(high, n - 1);
        else if (predicate.comparison === "lte") high = Math.min(high, n);
        else if (predicate.comparison === "gt") low = Math.max(low, n + 1);
        else if (predicate.comparison === "gte") low = Math.max(low, n);
        else supported = false;
      }
      if (supported && low <= high) intervals.push([low, high]);
    }
  intervals.sort((a, b) => a[0] - b[0]);
  let end = -1;
  for (const [low, high] of intervals) {
    if (low > end + 1) return false;
    end = Math.max(end, high);
  }
  return end === Infinity;
}
function evaluate(mode: InteractionMode) {
  // Scoring a subset never removes legality obligations of another selected clause.
  if (mode.effects.some((effect) => effect.controllers === "unresolved"))
    mode.unsupportedReasons.push("unresolved-target-controller");
  if (mode.channel === "stax") {
    // Exiling a graveyard is graveyard hate, not coverage of battlefield permanent types.
    mode.scopeFactor = 1;
    if (
      !mode.effects.every((effect) =>
        effect.selector.anyOf.some(
          (branch) =>
            branch.allOf.length > 0 &&
            branch.allOf.every(
              (predicate) => predicate.kind === "object-kind" && predicate.value === "card",
            ),
        ),
      )
    ) {
      mode.unsupportedReasons.push("restricted-graveyard-hate-needs-policy");
    }
    mode.qualityFactor = mode.unsupportedReasons.length ? null : policy.quality.exile;
    mode.baseEffectiveness =
      mode.mana === null || mode.qualityFactor === null
        ? null
        : evaluateRoleUnits("stax", {
            mana: mode.mana,
            scope: mode.scopeFactor,
            quality: mode.qualityFactor,
            repeatable: mode.repeatable,
            instant: mode.instant,
          });
    return;
  }
  const battlefieldEffects = mode.effects.filter((effect) => effect.zones.includes("battlefield"));
  const categories = [...new Set(battlefieldEffects.flatMap((effect) => effect.coveredCardTypes))];
  mode.scopeFactor = Math.max(
    p.minimumBreadth,
    Math.min(
      p.maximumBreadth,
      categories.reduce(
        (sum, type) => sum + (p.typeBreadth[type as keyof typeof p.typeBreadth] ?? 0),
        0,
      ),
    ),
  );
  const qualityByType = new Map<string, number>();
  for (const effect of battlefieldEffects) {
    let value: number =
      effect.disposition === "destroy"
        ? policy.quality.destroy
        : effect.disposition === "exile"
          ? policy.quality.exile
          : effect.disposition === "bounce"
            ? policy.quality.bounce
            : effect.disposition === "toughness-reduction"
              ? p.toughnessReduction
              : effect.disposition === "ability-loss"
                ? p.abilityLoss
                : p[effect.disposition];
    if (["damage", "toughness-reduction"].includes(effect.disposition)) {
      if (effect.amount === null) {
        mode.unsupportedReasons.push("variable-removal-threshold");
        continue;
      }
      value *= Math.min(1, Math.abs(effect.amount) / p.damageReference);
    }
    if (effect.chooser === "affected-player") value *= p.opponentChooses;
    else if (effect.chooser === "unresolved")
      mode.unsupportedReasons.push("unresolved-sacrifice-chooser");
    for (const type of effect.coveredCardTypes) {
      const compatible = battlefieldEffects.filter(
        (other) => other.disposition === effect.disposition && other.duration === effect.duration,
      );
      const factor =
        effect.restrictions.length && !fullCategoryCoverage(compatible, type)
          ? p.restrictedSelector
          : 1;
      qualityByType.set(type, Math.max(qualityByType.get(type) ?? 0, value * factor));
    }
  }
  const totalWeight = categories.reduce(
    (sum, type) => sum + (p.typeBreadth[type as keyof typeof p.typeBreadth] ?? 0),
    0,
  );
  let quality =
    totalWeight > 0
      ? categories.reduce(
          (sum, type) =>
            sum +
            (qualityByType.get(type) ?? 0) * p.typeBreadth[type as keyof typeof p.typeBreadth],
          0,
        ) / totalWeight
      : 0;
  if (mode.explicitlyAsymmetric) quality *= p.asymmetricWipe;
  for (const kind of new Set(mode.compensation.map((effect) => effect.kind)))
    quality *= p.compensation[kind];
  mode.qualityFactor = mode.unsupportedReasons.length ? null : quality;
  mode.baseEffectiveness =
    mode.mana === null || mode.qualityFactor === null
      ? null
      : evaluateRoleUnits(mode.channel, {
          mana: mode.mana,
          scope: mode.scopeFactor,
          quality,
          repeatable: mode.repeatable,
          instant: mode.instant,
        });
}

/** Source-bound potential role uses; no opposing board state is inferred. */
export function projectInteractionModes(
  basic: Inputs,
  options?: {
    costReference: { chosenValue: number; availableLife: number; availableMana: number };
  },
): InteractionMode[] {
  if (
    options &&
    (![
      options.costReference.chosenValue,
      options.costReference.availableLife,
      options.costReference.availableMana,
    ].every((value) => Number.isSafeInteger(value) && value >= 0) ||
      options.costReference.chosenValue > conditionalPolicy.conditionalRemoval.maximumChosenValue)
  )
    throw new Error("Invalid conditional removal reference");
  const result: InteractionMode[] = [];
  for (const card of basic.intrinsicCapabilities.cards) {
    const fact = basic.cardFacts.find((fact) => fact.oracleId === card.oracleId);
    if (!fact || card.profile.oracleId !== card.oracleId)
      throw new Error("Interaction profile binding mismatch");
    for (const [ai, ability] of card.profile.abilities.entries()) {
      if (ability.kind === "static" || !("conditions" in ability)) continue;
      const declaration = ability as Declaration,
        pointer = "/abilities/" + ai;
      const effects = declaration.instructions.flatMap((instruction, ii) =>
        effectsFor(declaration, instruction, ii, pointer),
      );
      if (!effects.length) continue;
      if (hash(card.profile) !== card.profileHash)
        throw new Error("Interaction profile binding mismatch");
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
        throw new Error("Unbound interaction definition");
      const face = fact.faces.find((face) => face.faceIndex === ability.origin.faceIndex)!;
      const proof = evidence(fact, ability),
        cost = activation(declaration);
      const additionalCosts: InteractionMode["additionalCosts"] = [];
      const overloads: Array<{ mana: number | null; evidenceIds: string[]; ruleNumbers: string[] }> = [];
      const parseOverloadCost = (statement: string): { mana: number | null } | null => {
        const braced = /\bOverload(?:\s*[-—:]\s*|\s+)((?:\{[^}]+\})+)/i.exec(statement)?.[1];
        if (braced) {
          if (/\{[XYZ]\}/i.test(braced)) return { mana: null };
          return { mana: computeManaCostMv(braced) };
        }
        const forgeRaw = /\bOverload\s*:\s*([0-9WUBRGCXYZS/P]+(?:\s+[0-9WUBRGCXYZS/P]+)*)/i.exec(
          statement,
        )?.[1];
        if (forgeRaw) {
          const tokens = forgeRaw.trim().split(/\s+/).filter(Boolean);
          if (tokens.length === 0) return null;
          if (tokens.some((token) => /^[XYZ]$/i.test(token))) return { mana: null };
          const normalized = tokens.map((token) => `{${token.toUpperCase()}}`).join("");
          return { mana: computeManaCostMv(normalized) };
        }
        return null;
      };
      for (const [ci, candidate] of card.profile.abilities.entries()) {
        if (candidate.origin.faceIndex !== face.faceIndex || !("instructions" in candidate))
          continue;
        candidate.instructions.forEach((instruction, ii) => {
          if (!("operation" in instruction) || !("statement" in instruction)) return;
          if (String(instruction.operation) === "additional-cost")
            additionalCosts.push({
              locator: "/abilities/" + ci + "/instructions/" + ii,
              statement: instruction.statement,
              evidenceIds: evidence(fact, candidate),
            });
          if (!("keyword" in instruction) || String(instruction.keyword) !== "overload") return;
          const parsedOverload = parseOverloadCost(instruction.statement);
          if (!parsedOverload) throw new Error("Unsupported bound overload cost");
          overloads.push({
            mana: parsedOverload.mana,
            evidenceIds: evidence(fact, candidate),
            ruleNumbers: candidate.ruleNumbers,
          });
        });
      }
      const selectionOptions = selections(declaration, effects);
      for (const selected of selectionOptions.groups) {
        const variants: Array<{
          paymentKind: InteractionMode["paymentKind"];
          effects: RemovalEffect[];
          mana: number | null;
          paymentEvidenceIds: string[];
          ruleNumbers: string[];
        }> = [
          {
            paymentKind:
              ability.kind === "spell"
                ? "printed"
                : ability.kind === "activated"
                  ? "activation"
                  : "trigger",
            effects: selected,
            mana:
              face.hasVariableMana || !face.manaCost || cost.mana === null
                ? null
                : computeManaCostMv(face.manaCost) + cost.mana,
            paymentEvidenceIds: proof,
            ruleNumbers: ability.ruleNumbers,
          },
        ];
        if (ability.kind === "spell" && selected.every((effect) => effect.selection === "target"))
          variants.push(
            ...overloads.map((overload) => ({
              paymentKind: "overload" as const,
              effects: selected.map((effect) => ({ ...effect, selection: "all" })),
              mana: overload.mana,
              paymentEvidenceIds: overload.evidenceIds,
              ruleNumbers: [...new Set([...ability.ruleNumbers, ...overload.ruleNumbers])],
            })),
          );
        for (const variant of variants) {
          const battlefield = variant.effects.filter((effect) =>
            effect.zones.includes("battlefield"),
          );
          const channel = !battlefield.length
            ? "stax"
            : battlefield.some(
                  (effect) => effect.selection === "all" && effect.disposition !== "sacrifice",
                )
              ? "board-wipe"
              : "spot-removal";
          const linkedReturnRefs = variant.effects.some((effect) =>
            effect.zones.includes("graveyard"),
          )
            ? declaration.instructions.flatMap((instruction, ii) => {
                if (
                  !["delayed-trigger", "move-zone"].includes(String(instruction.operation)) ||
                  !/\breturn\b[^.\n]*\bgraveyards?\b/i.test(instruction.statement) ||
                  !declaration.queries.some(
                    (query) =>
                      instruction.queryKeys.includes(query.queryKey) &&
                      query.kind === "objects" &&
                      zones(query).includes("exile") &&
                      query.objects.anyOf.some((branch) =>
                        branch.allOf.some(
                          (predicate) =>
                            predicate.kind === "source-relation" &&
                            predicate.value === "linked-object",
                        ),
                      ),
                  )
                )
                  return [];
                return [
                  {
                    definitionId: binding.definitionId,
                    locator: pointer + "/instructions/" + ii,
                    evidenceIds: proof,
                    statement: instruction.statement,
                  },
                ];
              })
            : [];
          const mode: InteractionMode = {
            modeId:
              "interaction-mode:" +
              hash({
                oracleId: card.oracleId,
                profileHash: card.profileHash,
                definitionId: binding.definitionId,
                paymentKind: variant.paymentKind,
                effects: variant.effects.map((effect) => [
                  effect.locator,
                  effect.queryKey,
                  effect.selection,
                ]),
              }),
            oracleId: card.oracleId,
            faceIndex: face.faceIndex,
            definitionId: binding.definitionId,
            locator: selected[0].locator,
            instructionLocators: [...new Set(selected.map((effect) => effect.locator))],
            evidenceIds: proof,
            profileHash: card.profileHash,
            exclusiveGroup: card.oracleId + ":" + (ability.kind === "spell" ? "cast" : pointer),
            channel,
            ...variant,
            instant:
              ability.kind === "activated"
                ? "activationTiming" in declaration && declaration.activationTiming === "priority"
                : face.cardTypes.includes("Instant") || fact.keywords.includes("Flash"),
            repeatable: cost.repeatable,
            explicitlyAsymmetric:
              channel === "board-wipe" &&
              variant.effects.every((effect) => effect.controllers === "opponents-only"),
            linkedReturnRefs,
            compensation: compensation(declaration, selected, pointer, proof),
            additionalCosts,
            conditionStatements: declaration.conditions.map((c) => c.statement),
            unsupportedReasons: selectionOptions.unsupported ? ["unsupported-mode-choice"] : [],
            scopeFactor: 0,
            qualityFactor: null,
            baseEffectiveness: null,
          };
          const hasChoice = declaration.instructions.some(
            (instruction) => String(instruction.operation) === "choice",
          );
          if (
            declaration.conditions.some((condition) => {
              const choiceCondition =
                hasChoice &&
                String(condition.kind) === "cast" &&
                /\bchoose\b/i.test(condition.statement) &&
                !/\bif\b|\bunless\b|\bwhile\b/i.test(condition.statement);
              const compensationCondition =
                condition.kind === "resolution" &&
                /\bputs?\b[^.\n]*\bonto the battlefield\b/i.test(condition.statement) &&
                !selected.some((effect) => condition.queryKeys.includes(effect.queryKey)) &&
                mode.compensation.some((compensation) => {
                  const index = Number(compensation.locator.split("/")[4]);
                  return declaration.instructions[index].queryKeys.some((key) =>
                    condition.queryKeys.includes(key),
                  );
                });
              return !choiceCondition && !compensationCondition;
            })
          )
            mode.unsupportedReasons.push("interaction-condition-requires-state");
          if (
            additionalCosts.length ||
            (ability.kind === "activated" &&
              declaration.kind === "activated" &&
              declaration.costs.some((cost) => !["mana", "tap-source"].includes(cost.kind)))
          )
            mode.unsupportedReasons.push("additional-payment-requires-state");
          if (linkedReturnRefs.length)
            mode.unsupportedReasons.push("temporary-graveyard-exile-needs-policy");
          if (mode.mana === null) mode.unsupportedReasons.push("unquantified-interaction-payment");
          evaluate(mode);
          if (options) applyCostReference(basic, card, mode, options.costReference);
          result.push(mode);
        }
      }
    }
  }
  return result;
}

/** This reference binds a chosen threshold to its mandatory casting payment.
 * It says nothing about which opposing objects are present or will be removed. */
function applyCostReference(
  basic: Inputs,
  card: Inputs["intrinsicCapabilities"]["cards"][number],
  mode: InteractionMode,
  reference: { chosenValue: number; availableLife: number; availableMana: number },
) {
  if (
    mode.paymentKind !== "printed" ||
    !mode.effects.some(
      (effect) =>
        effect.amount === null && ["damage", "toughness-reduction"].includes(effect.disposition),
    )
  )
    return;
  const fact = basic.cardFacts.find((fact) => fact.oracleId === card.oracleId)!,
    face = fact.faces.find((face) => face.faceIndex === mode.faceIndex)!;
  const bindings: NonNullable<InteractionMode["conditionalRemovalReference"]>["quantityBindings"] =
    [];
  const variables = new Set<string>();
  for (const effect of mode.effects) {
    if (effect.amount !== null || !["damage", "toughness-reduction"].includes(effect.disposition))
      continue;
    const ai = Number(effect.locator.split("/")[2]),
      ability = card.profile.abilities[ai];
    if (ability.kind !== "spell" || !("quantities" in ability)) return;
    const instruction = ability.instructions[Number(effect.locator.split("/")[4])],
      quantities = ability.quantities.filter((quantity) =>
        instruction.quantityKeys.includes(quantity.quantityKey),
      );
    if (
      quantities.length !== 1 ||
      quantities[0].kind !== "chosen-value" ||
      quantities[0].chosenAt !== "casting" ||
      !/^[XYZ]$/.test(quantities[0].symbol)
    )
      return;
    variables.add(quantities[0].symbol);
    bindings.push({
      definitionId: mode.definitionId,
      quantityRef:
        "/abilities/" +
        ai +
        "/quantities/" +
        ability.quantities.findIndex(
          (quantity) => quantity.quantityKey === quantities[0].quantityKey,
        ),
      instructionRef: effect.locator,
      value: reference.chosenValue,
    });
  }
  if (variables.size !== 1 || !mode.additionalCosts.length) return;
  const symbol = [...variables][0],
    paymentEvidenceIds: string[] = [];
  for (const cost of mode.additionalCosts) {
    const ai = Number(cost.locator.split("/")[2]),
      ability = card.profile.abilities[ai];
    if (!("quantities" in ability)) return;
    const instruction = ability.instructions[Number(cost.locator.split("/")[4])],
      quantities = ability.quantities.filter((quantity) =>
        instruction.quantityKeys.includes(quantity.quantityKey),
      );
    if (
      String(instruction.operation) !== "additional-cost" ||
      !new RegExp("\\bpay " + symbol + " life\\b", "i").test(instruction.statement) ||
      quantities.length !== 1 ||
      quantities[0].kind !== "chosen-value" ||
      quantities[0].chosenAt !== "casting" ||
      quantities[0].symbol !== symbol ||
      !ability.queries.some(
        (query) =>
          instruction.queryKeys.includes(query.queryKey) &&
          query.kind === "players" &&
          query.players === "you",
      )
    )
      return;
    const binding = card.abilities.find(
      (binding) => binding.pointer === "/abilities/" + ai && binding.key === ability.abilityKey,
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
      throw new Error("Conditional removal payment binding mismatch");
    bindings.push({
      definitionId: binding.definitionId,
      quantityRef:
        "/abilities/" +
        ai +
        "/quantities/" +
        ability.quantities.findIndex(
          (quantity) => quantity.quantityKey === quantities[0].quantityKey,
        ),
      instructionRef: cost.locator,
      value: reference.chosenValue,
    });
    paymentEvidenceIds.push(...cost.evidenceIds);
  }
  const printedSymbols = [...(face.manaCost ?? "").matchAll(/\{([XYZ])\}/g)].map(
    (match) => match[1],
  );
  if (!face.manaCost || printedSymbols.some((value) => value !== symbol)) return;
  const manaPaid = computeManaCostMv(face.manaCost) + printedSymbols.length * reference.chosenValue,
    lifePaid = mode.additionalCosts.length * reference.chosenValue;
  mode.effects = mode.effects.map((effect) =>
    bindings.some((binding) => binding.instructionRef === effect.locator)
      ? { ...effect, amount: reference.chosenValue }
      : effect,
  );
  const sourceModeId = mode.modeId;
  mode.mana = manaPaid;
  mode.unsupportedReasons = mode.unsupportedReasons.filter(
    (reason) =>
      ![
        "variable-removal-threshold",
        "additional-payment-requires-state",
        "unquantified-interaction-payment",
      ].includes(reason),
  );
  mode.conditionalRemovalReference = {
    schemaVersion: "ConditionalRemovalReference@1",
    policyVersion: conditionalPolicy.version,
    scope: conditionalPolicy.conditionalRemoval.scope,
    sourceModeId,
    chosenSymbol: symbol,
    chosenValue: reference.chosenValue,
    availableLife: reference.availableLife,
    availableMana: reference.availableMana,
    lifePaid,
    lifeAfterPayment: reference.availableLife - lifePaid,
    manaPaid,
    status:
      lifePaid < reference.availableLife && manaPaid <= reference.availableMana
        ? "reference-evaluated"
        : "known-unavailable",
    quantityBindings: bindings,
    paymentEvidenceIds: [...new Set(paymentEvidenceIds)].sort(),
    assumptions: [
      "declared-cost-resources-not-source-arrival",
      "no-opposing-board-or-kill-probability",
      "no-other-life-payment-replacement-or-survival-effect",
    ],
  };
  mode.modeId =
    "interaction-mode:" +
    hash({
      sourceModeId,
      reference: mode.conditionalRemovalReference,
      policy: conditionalPolicy.version,
    });
  evaluate(mode);
  if (mode.qualityFactor !== null) {
    mode.qualityFactor *=
      mode.conditionalRemovalReference.status === "known-unavailable"
        ? 0
        : 1 / (1 + lifePaid / conditionalPolicy.conditionalRemoval.lifeCostScale);
    mode.baseEffectiveness = evaluateRoleUnits(mode.channel, {
      mana: manaPaid,
      scope: mode.scopeFactor,
      quality: mode.qualityFactor,
      repeatable: mode.repeatable,
      instant: mode.instant,
    });
  }
}
