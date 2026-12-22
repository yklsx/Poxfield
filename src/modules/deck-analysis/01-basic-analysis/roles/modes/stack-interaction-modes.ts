import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import type { BasicAnalysisHandoffV7 } from "../../basic-v2";
import type {
  SelectorAst,
  SelectorPredicate,
} from "@/modules/data-foundation/semantics/selector-evaluator";
import {
  ROLE_EFFECTIVENESS_V2_POLICY as policy,
  evaluateRoleUnits,
} from "../role-effectiveness-policy";
import { computeManaCostMv } from "../../mana-v2";

type Input = Pick<BasicAnalysisHandoffV7, "cardFacts" | "intrinsicCapabilities">;
type Card = Input["intrinsicCapabilities"]["cards"][number];
type Ability = Card["profile"]["abilities"][number];
type Declaration = Extract<Ability, { conditions: unknown }>;
type Instruction = Declaration["instructions"][number];
type Query = Declaration["queries"][number];
type Effect = {
  locator: string;
  statement: string;
  operation: "counter" | "exile" | "return-hand" | "put-library" | "redirect";
  queryPointer: string;
  queryKey: string;
  zones: string[];
  objectKinds: string[];
  coveredCardTypes: string[];
  excludedCardTypes: string[];
  selector: SelectorAst;
  restrictions: SelectorPredicate[];
  qualifier: string | null;
  selection: string;
  perspective: string;
  relation: string;
  chooser: "object-owner" | "effect-controller";
  duration: string;
  targetCount:
    | { kind: "fixed"; value: number }
    | { kind: "chosen-number"; minimum: number; maximum: number | null }
    | { kind: "unquantified" };
};
type ResourceEffect = {
  resourceKind: string;
  resolutionTiming: "immediate" | "delayed";
  definitionId: string;
  locator: string;
  statement: string;
  operation: string;
  queryPointers: string[];
  quantityPointers: string[];
  evidenceIds: string[];
  contributionOwner: "other-role";
};
export type StackInteractionMode = {
  schemaVersion: "StackInteractionMode@1";
  policyVersion: "RoleEffectivenessPolicy@2";
  contributionOwner:
    "deck-stack-interaction" | "source-protection-diagnostic" | "restriction-diagnostic";
  modeId: string;
  oracleId: string;
  faceIndex: number;
  definitionId: string;
  locator: string;
  profileHash: string;
  evidenceIds: string[];
  ruleNumbers: string[];
  resolutionReplacements: Array<{
    locator: string;
    statement: string;
    evidenceIds: string[];
    destination: "hand" | "exile" | "library" | "unresolved";
  }>;
  instructionLocators: string[];
  paymentEvidenceIds: string[];
  exclusiveGroup: string;
  effects: Effect[];
  counterKind:
    "hard" | "soft-tax" | "stack-exile" | "temporary-stack-removal" | "redirection" | "mixed";
  tax: {
    status: "known" | "state-dependent" | "unquantified";
    manaExpression: string | null;
    manaAmount: number | null;
    payer: "target-controller" | "unresolved";
    statement: string;
  } | null;
  alternativePayments: Array<{
    definitionId: string;
    pointer: string;
    statement: string;
    conditions: string[];
    evidenceIds: string[];
    queries: Array<{ pointer: string; query: Query }>;
    quantities: Declaration["quantities"];
  }>;
  additionalCosts: Array<{
    definitionId: string;
    locator: string;
    statement: string;
    evidenceIds: string[];
  }>;
  activationCosts: Array<{ kind: string }>;
  sourceScope: Ability["functionScope"];
  activationTiming: string | null;
  limit: unknown;
  printedMana: number | null;
  activationMana: number | null;
  mana: number | null;
  instant: boolean;
  repeatable: boolean;
  conditionStatements: string[];
  compensation: ResourceEffect[];
  benefits: ResourceEffect[];
  requiredContext: string[];
  unsupportedReasons: string[];
  scopeFactor: number;
  qualityFactor: number | null;
  baseEffectiveness: number | null;
};
const p = policy.stack;
function proof(input: Input, card: Card, ability: Ability, ai: number) {
  const fact = input.cardFacts.find((fact) => fact.oracleId === card.oracleId),
    binding = card.abilities.find(
      (binding) => binding.pointer === "/abilities/" + ai && binding.key === ability.abilityKey,
    );
  if (
    !fact ||
    card.profile.oracleId !== card.oracleId ||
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
    throw new Error("Stack interaction profile or definition binding mismatch");
  const face = fact.faces.find((face) => face.faceIndex === ability.origin.faceIndex);
  if (!face) throw new Error("Missing stack interaction face");
  const evidenceIds = ability.origin.lineIndexes.map((index) => {
    const line = face.abilityLines.find((line) => line.lineIndex === index);
    if (!line || line.evidence.sourceId !== fact.oracleId || line.evidence.excerpt !== line.text)
      throw new Error("Missing or detached stack interaction evidence line");
    return line.evidence.evidenceId;
  });
  if (!evidenceIds.length) throw new Error("Stack interaction lacks source line evidence");
  return { fact, face, binding, evidenceIds };
}
function operation(instruction: Instruction): Effect["operation"] | null {
  const op = String(instruction.operation),
    text = instruction.statement;
  if (op === "counter") return "counter";
  if (
    (["change-target", "change-targets", "redirect"].includes(op) ||
      (op === "choice" && /\b(?:choose|change) (?:new |a |the )?targets?\b/i.test(text))) &&
    !/\b(?:copy|copies)\b/i.test(text)
  )
    return "redirect";
  if (!["move-zone", "exile-linked"].includes(op)) return null;
  if (/^Exile\b/i.test(text)) return "exile";
  if (/\breturn\b.*\bhand\b/i.test(text)) return "return-hand";
  return /\b(?:puts?|shuffle|move)\b.*\blibrary\b/i.test(text) ? "put-library" : null;
}
const queryZones = (query: Query) =>
  query.kind !== "objects"
    ? []
    : query.location.kind === "zone"
      ? [query.location.zone]
      : query.location.kind === "zones"
        ? query.location.zones
        : [];
function effects(ability: Declaration, ai: number): Effect[] {
  return ability.instructions.flatMap((instruction, ii) => {
    const kind = operation(instruction);
    if (!kind) return [];
    return ability.queries.flatMap((query, qi) => {
      if (
        query.kind !== "objects" ||
        !instruction.queryKeys.includes(query.queryKey) ||
        !queryZones(query).includes("stack") ||
        ["source", "created-object", "referenced-object"].includes(query.selection)
      )
        return [];
      const kinds = new Set<string>(),
        covered = new Set<string>(),
        excluded = new Set<string>(),
        restrictions: SelectorPredicate[] = [];
      for (const branch of query.objects.anyOf) {
        const branchKinds = branch.allOf.flatMap((predicate) =>
          predicate.kind === "object-kind" ? [String(predicate.value)] : [],
        );
        for (const value of branchKinds)
          if (["spell", "ability", "activated-ability", "triggered-ability"].includes(value))
            kinds.add(value);
        const positive = branch.allOf.flatMap((predicate) =>
            predicate.kind === "card-type" && predicate.operator !== "is-not"
              ? [String(predicate.value)]
              : [],
          ),
          negative = branch.allOf.flatMap((predicate) =>
            predicate.kind === "card-type" && predicate.operator === "is-not"
              ? [String(predicate.value)]
              : [],
          );
        for (const type of negative) excluded.add(type);
        if (branchKinds.includes("spell"))
          for (const type of positive.length ? positive : p.spellTypes)
            if (!negative.includes(type)) covered.add(type);
        restrictions.push(
          ...branch.allOf.filter(
            (predicate) => !["object-kind", "card-type", "any-object"].includes(predicate.kind),
          ),
        );
        if (positive.length > 1)
          restrictions.push({ kind: "multiple-required-card-types", value: positive.length });
      }
      if (!kinds.size) return [];
      const quantities = (
          ability.quantities as Array<
            | Declaration["quantities"][number]
            | {
                quantityKey: string;
                kind: "chosen-number";
                minimum: number;
                maximum: number | null;
              }
          >
        ).filter((quantity) => instruction.quantityKeys.includes(quantity.quantityKey)),
        chosen = quantities.find((quantity) => quantity.kind === "chosen-number"),
        fixed = quantities.find((quantity) => quantity.kind === "constant");
      const targetCount: Effect["targetCount"] =
        chosen?.kind === "chosen-number"
          ? { kind: "chosen-number", minimum: chosen.minimum, maximum: chosen.maximum }
          : fixed?.kind === "constant"
            ? { kind: "fixed", value: fixed.value }
            : query.selection === "target" &&
                !/\b(?:any number|two|three|four|all)\b/i.test(query.qualifier ?? "")
              ? { kind: "fixed", value: 1 }
              : { kind: "unquantified" };
      return [
        {
          locator: "/abilities/" + ai + "/instructions/" + ii,
          statement: instruction.statement,
          operation: kind,
          queryPointer: "/abilities/" + ai + "/queries/" + qi,
          queryKey: query.queryKey,
          zones: queryZones(query),
          objectKinds: [...kinds].sort(),
          coveredCardTypes: [...covered].sort(),
          excludedCardTypes: [...excluded].sort(),
          selector: query.objects as SelectorAst,
          restrictions,
          qualifier: query.qualifier ?? null,
          selection: query.selection,
          perspective: query.perspective,
          relation: query.relation,
          chooser:
            kind === "put-library" && /\bowner\b/i.test(instruction.statement)
              ? "object-owner"
              : "effect-controller",
          duration: instruction.duration,
          targetCount,
        },
      ];
    });
  });
}
function taxFor(ability: Declaration, selected: Effect[]): StackInteractionMode["tax"] {
  const statement = [
    ...selected.map((effect) => effect.statement),
    ...ability.conditions.map((condition) => condition.statement),
  ]
    .filter((text) => /\bunless\b|\bmay pay\b/i.test(text))
    .join(" ");
  if (!statement) return null;
  const match = /\b(?:pays?|pay)\s+((?:\{[^}]+\})+)/i.exec(statement),
    expression = match?.[1] ?? null,
    dynamic = /\b(?:plus|additional|for each|equal to|waterbend)\b/i.test(statement),
    known = expression !== null && !/\{[XYZS]\}/i.test(expression) && !dynamic,
    payer =
      /\b(?:its|that spell.s|target spell.s) controller\b/i.test(statement) ||
      ability.queries.some(
        (query) =>
          query.kind === "players" &&
          ["target-controller", "object-controller"].includes(query.players),
      )
        ? "target-controller"
        : "unresolved";
  return {
    status: dynamic
      ? "state-dependent"
      : known && payer !== "unresolved"
        ? "known"
        : "unquantified",
    manaExpression: expression,
    manaAmount: known ? computeManaCostMv(expression) : null,
    payer,
    statement,
  };
}
function activation(ability: Declaration) {
  if (ability.kind !== "activated") return 0;
  if (!("costs" in ability)) return null;
  let mana = 0;
  for (const cost of ability.costs as Array<{
    kind: string;
    generic?: number;
    pips?: Record<string, number>;
    hybridSymbols?: string[];
  }>) {
    if (cost.kind === "mana" || cost.kind === "hybrid-mana") {
      if (
        !Number.isFinite(cost.generic) ||
        !cost.pips ||
        Object.values(cost.pips).some((value) => !Number.isFinite(value) || value < 0)
      )
        return null;
      mana += cost.generic! + Object.values(cost.pips).reduce((sum, n) => sum + n, 0);
      if (cost.kind === "hybrid-mana") {
        if (
          !Array.isArray(cost.hybridSymbols) ||
          cost.hybridSymbols.some(
            (symbol) => typeof symbol !== "string" || !/^(?:\{[^}]+\})+$/.test(symbol),
          )
        )
          return null;
        mana += cost.hybridSymbols.reduce((sum, symbol) => sum + computeManaCostMv(symbol), 0);
      }
    } else if (
      ![
        "tap-source",
        "sacrifice-source",
        "pay-life",
        "discard",
        "exile",
        "sacrifice",
        "remove-counters",
        "loyalty",
      ].includes(cost.kind)
    )
      return null;
  }
  return mana;
}

/** Structural role factors. Opportunities, legal new targets and optional
 * payments remain explicit downstream conditions; this never simulates an opponent. */
export function projectStackInteractionModes(input: Input): StackInteractionMode[] {
  const result: StackInteractionMode[] = [];
  for (const card of input.intrinsicCapabilities.cards)
    for (const [ai, raw] of card.profile.abilities.entries()) {
      if (raw.kind === "static" || !("conditions" in raw)) continue;
      const ability = raw as Declaration,
        selected = effects(ability, ai);
      if (!selected.length) continue;
      if (selected.length > p.maximumModeEffects)
        throw new Error("Stack interaction mode effect budget exceeded");
      const { fact, face, binding, evidenceIds } = proof(input, card, raw, ai),
        alternativePayments: StackInteractionMode["alternativePayments"] = [],
        additionalCosts: StackInteractionMode["additionalCosts"] = [],
        compensation: ResourceEffect[] = [],
        benefits: ResourceEffect[] = [];
      for (const [oi, other] of card.profile.abilities.entries()) {
        if (other.origin.faceIndex !== face.faceIndex || !("conditions" in other)) continue;
        const declaration = other as Declaration;
        for (const [ii, instruction] of declaration.instructions.entries()) {
          const op = String(instruction.operation),
            special = op === "alternative-cost" || op === "additional-cost",
            resource =
              ["draw", "create-token", "search", "add-mana", "produce-mana", "gain-life"].includes(
                op,
              ) ||
              (op === "delayed-trigger" && /\b(?:draw|add)\b/i.test(instruction.statement));
          if (!special && !resource) continue;
          const source = proof(input, card, other, oi),
            pointer = "/abilities/" + oi,
            locator = pointer + "/instructions/" + ii;
          if (op === "alternative-cost")
            alternativePayments.push({
              definitionId: source.binding.definitionId,
              pointer,
              statement: instruction.statement,
              conditions: declaration.conditions.map((condition) => condition.statement),
              evidenceIds: source.evidenceIds,
              queries: declaration.queries.map((query, qi) => ({
                pointer: pointer + "/queries/" + qi,
                query,
              })),
              quantities: declaration.quantities,
            });
          if (op === "additional-cost")
            additionalCosts.push({
              definitionId: source.binding.definitionId,
              locator,
              statement: instruction.statement,
              evidenceIds: source.evidenceIds,
            });
          if (resource) {
            const referenced = declaration.queries.filter((query) =>
                instruction.queryKeys.includes(query.queryKey),
              ),
              opponent = referenced.some(
                (query) =>
                  (query.kind === "players" &&
                    [
                      "target-controller",
                      "object-controller",
                      "object-owner",
                      "target-owner",
                    ].includes(query.players)) ||
                  (query.kind === "objects" &&
                    [
                      "target-controller",
                      "object-controller",
                      "object-owner",
                      "target-owner",
                    ].includes(query.perspective)),
              );
            const row = {
              resourceKind:
                op === "delayed-trigger" && /\bdraw\b/i.test(instruction.statement) ? "draw" : op,
              resolutionTiming:
                op === "delayed-trigger" ? ("delayed" as const) : ("immediate" as const),
              definitionId: source.binding.definitionId,
              locator,
              statement: instruction.statement,
              operation: op,
              queryPointers: declaration.queries.flatMap((query, qi) =>
                instruction.queryKeys.includes(query.queryKey) ? [pointer + "/queries/" + qi] : [],
              ),
              quantityPointers: declaration.quantities.flatMap((quantity, qi) =>
                instruction.quantityKeys.includes(quantity.quantityKey)
                  ? [pointer + "/quantities/" + qi]
                  : [],
              ),
              evidenceIds: source.evidenceIds,
              contributionOwner: "other-role" as const,
            };
            (opponent ||
            /\b(?:that spell.s|its|target spell.s) controller\b/i.test(instruction.statement)
              ? compensation
              : benefits
            ).push(row);
          }
        }
      }
      if (alternativePayments.length > p.maximumPaymentOptions)
        throw new Error("Stack interaction payment budget exceeded");
      const resolutionReplacements: StackInteractionMode["resolutionReplacements"] =
        ability.instructions.flatMap((instruction, ii) =>
          String(instruction.operation) === "replacement-effect" &&
          instruction.queryKeys.some((key) => selected.some((effect) => effect.queryKey === key))
            ? [
                {
                  locator: "/abilities/" + ai + "/instructions/" + ii,
                  statement: instruction.statement,
                  evidenceIds,
                  destination: /\bhand\b/i.test(instruction.statement)
                    ? ("hand" as const)
                    : /\bexile\b/i.test(instruction.statement)
                      ? ("exile" as const)
                      : /\blibrary\b/i.test(instruction.statement)
                        ? ("library" as const)
                        : ("unresolved" as const),
                },
              ]
            : [],
        );
      const eligibilityCondition = ability.conditions.some(
        (condition) =>
          condition.kind === "resolution" &&
          !/\b(?:unless|pay|mode|chosen)\b/i.test(condition.statement),
      );
      const printedMana =
          face.hasVariableMana || !face.manaCost ? null : computeManaCostMv(face.manaCost),
        activationMana = activation(ability),
        mana =
          printedMana === null || activationMana === null ? null : printedMana + activationMana,
        tax = taxFor(ability, selected),
        kinds = new Set(selected.map((effect) => effect.operation)),
        counterKind: StackInteractionMode["counterKind"] =
          kinds.size > 1
            ? "mixed"
            : kinds.has("redirect")
              ? "redirection"
              : kinds.has("exile")
                ? "stack-exile"
                : kinds.has("return-hand") || kinds.has("put-library")
                  ? "temporary-stack-removal"
                  : tax
                    ? "soft-tax"
                    : "hard";
      const types = new Set(selected.flatMap((effect) => effect.coveredCardTypes)),
        onlyAbilities = selected.every((effect) => !effect.objectKinds.includes("spell")),
        restricted =
          eligibilityCondition || selected.some((effect) => effect.restrictions.length > 0),
        controllerRestricted = selected.some(
          (effect) => effect.perspective !== "any" || effect.relation !== "any",
        ),
        scopeFactor =
          Math.max(p.minimumBreadth, types.size / p.spellTypes.length) *
          (restricted ? p.restrictedTarget : 1) *
          (controllerRestricted ? p.restrictedController : 1) *
          (onlyAbilities ? p.abilityOnly : 1),
        unsupportedReasons: string[] = [],
        requiredContext: string[] = [];
      if (resolutionReplacements.some((effect) => effect.destination === "unresolved"))
        unsupportedReasons.push("unresolved-counter-destination-replacement");
      if (eligibilityCondition) requiredContext.push("effect-eligibility-condition");
      if (mana === null) unsupportedReasons.push("unquantified-stack-interaction-payment");
      if (tax && tax.status !== "known")
        unsupportedReasons.push("unquantified-counter-tax-or-payer");
      if (ability.conditions.length && !tax) requiredContext.push("ability-conditions");
      if (additionalCosts.length) requiredContext.push("additional-cast-payment");
      if (alternativePayments.length) requiredContext.push("alternative-payment-conditions");
      if (counterKind === "redirection")
        requiredContext.push("targeted-stack-object", "legal-new-targets");
      if (ability.kind === "triggered") requiredContext.push("trigger-occurrence");
      if (ability.kind === "activated")
        requiredContext.push("source-in-function-zone", "activation-resources");
      let quality = policy.quality.hardCounter;
      if (counterKind === "soft-tax")
        quality *=
          tax?.manaAmount === null || tax?.manaAmount === 0
            ? 0
            : Math.max(p.minimumTaxQuality, Math.min(1, tax!.manaAmount! / p.taxReference));
      else if (counterKind === "stack-exile") quality *= p.stackExile;
      else if (counterKind === "redirection") quality *= p.redirection;
      else if (counterKind === "temporary-stack-removal")
        quality *= kinds.has("return-hand") ? p.temporaryHand : p.temporaryLibrary;
      if (resolutionReplacements.some((effect) => effect.destination === "hand"))
        quality *= p.temporaryHand;
      else if (resolutionReplacements.some((effect) => effect.destination === "library"))
        quality *= p.temporaryLibrary;
      for (const effect of compensation)
        if (Object.hasOwn(p.compensation, effect.resourceKind))
          quality *= p.compensation[effect.resourceKind as keyof typeof p.compensation];
      const instant =
          ability.kind === "activated" && "activationTiming" in ability
            ? ability.activationTiming === "priority"
            : face.cardTypes.includes("Instant") || fact.keywords.includes("Flash"),
        repeatable =
          ability.kind === "activated" &&
          "costs" in ability &&
          !ability.costs.some((cost) =>
            ["sacrifice-source", "discard", "exile", "sacrifice"].includes(cost.kind),
          ),
        qualityFactor = unsupportedReasons.length ? null : quality,
        baseEffectiveness =
          qualityFactor === null || mana === null
            ? null
            : evaluateRoleUnits("counterspell", {
                mana,
                scope: scopeFactor,
                quality: qualityFactor,
                repeatable,
                instant,
              });
      const lines = face.abilityLines.filter((line) =>
          ability.origin.lineIndexes.includes(line.lineIndex),
        ),
        ward =
          ability.kind === "triggered" &&
          (lines.some((line) => /\bward\b/i.test(line.text)) ||
            ("events" in ability &&
              ability.events.some(
                (event) =>
                  String(event.kind) === "becomes-target" &&
                  ability.queries.some(
                    (query) =>
                      event.queryKeys.includes(query.queryKey) &&
                      query.kind === "objects" &&
                      query.selection === "source" &&
                      queryZones(query).includes("battlefield"),
                  ),
              ))),
        castRestriction =
          ability.kind === "triggered" &&
          "events" in ability &&
          ability.events.some(
            (event) => String(event.kind) === "spell-cast" || /\bcasts?\b/i.test(event.statement),
          ),
        contributionOwner: StackInteractionMode["contributionOwner"] = ward
          ? "source-protection-diagnostic"
          : castRestriction
            ? "restriction-diagnostic"
            : "deck-stack-interaction";
      result.push({
        schemaVersion: "StackInteractionMode@1",
        policyVersion: policy.version,
        contributionOwner,
        modeId:
          "stack-interaction:" +
          hash({
            oracleId: card.oracleId,
            profileHash: card.profileHash,
            definitionId: binding.definitionId,
            effects: selected,
            policy: policy.version,
          }),
        oracleId: card.oracleId,
        faceIndex: face.faceIndex,
        definitionId: binding.definitionId,
        locator: selected[0].locator,
        profileHash: card.profileHash,
        evidenceIds,
        ruleNumbers: [...new Set(ability.ruleNumbers)].sort(),
        resolutionReplacements,
        instructionLocators: [...new Set(selected.map((effect) => effect.locator))],
        paymentEvidenceIds: [
          ...new Set(
            [...alternativePayments, ...additionalCosts].flatMap((payment) => payment.evidenceIds),
          ),
        ],
        exclusiveGroup: card.oracleId + ":face:" + face.faceIndex + ":cast",
        effects: selected,
        counterKind,
        tax,
        alternativePayments,
        additionalCosts,
        activationCosts: "costs" in ability ? structuredClone(ability.costs) : [],
        sourceScope: ability.functionScope,
        activationTiming: "activationTiming" in ability ? ability.activationTiming : null,
        limit: "limit" in ability ? ability.limit : null,
        printedMana,
        activationMana,
        mana,
        instant,
        repeatable,
        conditionStatements: ability.conditions.map((condition) => condition.statement),
        compensation,
        benefits,
        requiredContext: [...new Set(requiredContext)].sort(),
        unsupportedReasons,
        scopeFactor,
        qualityFactor,
        baseEffectiveness,
      });
    }
  return result;
}
