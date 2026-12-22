import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import {
  matchesSelectorOnCard,
  type SelectorAst,
} from "@/modules/data-foundation/semantics/selector-evaluator";
import type { BasicAnalysisHandoffV7 } from "../../basic-v2";
import { computeManaCostMv, parseManaCostV2 } from "../../mana-v2";
import {
  ROLE_EFFECTIVENESS_V3_POLICY as policy,
  ROLE_EFFECTIVENESS_V4_POLICY,
  evaluateRoleUnits,
  type RoleChannel,
  type RoleUnitFactors,
} from "../role-effectiveness-policy";

type Input = Pick<BasicAnalysisHandoffV7, "cardFacts" | "intrinsicCapabilities">;
type Fact = Input["cardFacts"][number];
type Card = Input["intrinsicCapabilities"]["cards"][number];
type Quantity = { quantityKey: string; kind: string; value?: number; [key: string]: unknown };
type Query = {
  queryKey: string;
  kind: string;
  players?: string;
  location?: { kind: string; zone?: string; zones?: string[] };
  selection?: string;
  perspective?: string;
  relation?: string;
  objects?: SelectorAst;
  qualifier?: string | null;
};
type Instruction = {
  operation: string;
  statement: string;
  queryKeys: string[];
  quantityKeys: string[];
  duration: string;
  production?: { kind: string; mana?: Record<string, number>; amount?: string };
  [key: string]: unknown;
};
type Cost = {
  kind: string;
  generic?: number;
  pips?: Record<string, number>;
  hybridSymbols?: string[];
  queryKey?: string;
  count?: number;
  [key: string]: unknown;
};
type Ability = {
  abilityKey: string;
  kind: string;
  origin: { faceIndex: number; lineIndexes: number[] };
  functionScope: unknown;
  ruleNumbers: string[];
  queries: Query[];
  quantities: Quantity[];
  conditions: Array<{
    kind: string;
    statement: string;
    queryKeys: string[];
    quantityKeys: string[];
  }>;
  instructions: Instruction[];
  costs?: Cost[];
  events?: Array<{ kind: string; statement: string; queryKeys: string[] }>;
  activationTiming?: string;
  limit?: unknown;
};
type Proof = {
  fact: Fact;
  face: Fact["faces"][number];
  binding: Card["abilities"][number];
  evidenceIds: string[];
};
type Pool = {
  scope: "own-deck-potential-not-current-zone";
  eligibleCopies: number;
  unknownCopies: number;
  excludedSourceCopies: number;
  targets: Array<{ oracleId: string; copies: number; manaValue: number; cardTypes: string[] }>;
  opponentTargetsUnmodeled: boolean;
};
type CurveInput = {
  deploymentMana: number;
  activationMana: number;
  grossMana: number;
  consumesSource: boolean;
  tapRequired: boolean;
  creature: boolean;
  haste: boolean;
  entersTapped: boolean;
  untapsNormally: boolean;
};
type Curve = {
  netOnDeployment: number;
  nextTurnMainPhase: number | null;
  netPerUse: number;
  paybackTurns: number | "conditional" | "unreachable";
};
type Value = { channel: RoleChannel; factors: RoleUnitFactors; baseEffectiveness: number };
export type LifecycleRoleMode = {
  schemaVersion: "LifecycleRoleMode@1" | "LifecycleRoleMode@2";
  policyVersion: "RoleEffectivenessPolicy@3" | "RoleEffectivenessPolicy@4";
  modeId: string;
  inputHash: string;
  category: "acceleration" | "restriction" | "recursion";
  oracleId: string;
  faceIndex: number;
  definitionId: string;
  locator: string;
  profileHash: string;
  evidenceIds: string[];
  ruleNumbers: string[];
  instructionLocators: string[];
  exclusiveGroup: string;
  sourceScope: unknown;
  conditions: Ability["conditions"];
  events: NonNullable<Ability["events"]>;
  limit: unknown;
  deploymentMana: number | null;
  activationMana: number | null;
  activationCosts: Cost[];
  instant: boolean;
  alternativePayments: Array<{
    definitionId: string;
    pointer: string;
    statement: string;
    evidenceIds: string[];
    conditions: Ability["conditions"];
    queries: Query[];
    quantities: Quantity[];
  }>;
  additionalCosts: Array<{
    definitionId: string;
    locator: string;
    statement: string;
    evidenceIds: string[];
    pool: Pool | null;
  }>;
  targetPoolBindings?: Array<{
    definitionId: string;
    queryPointer: string;
    evidenceIds: string[];
    projection: "potential-enchant-eligibility-not-attachment";
  }>;
  targetPool: Pool;
  availability: "conditional" | "known-unavailable";
  status: "reference-evaluated" | "partial-reference" | "unquantified";
  requiredContext: string[];
  reasonCodes: string[];
  referenceAssumptions: string[];
  values: Value[];
  ramp?: {
    kind: "fixed-mana" | "land-search" | "mana-multiplier" | "cost-reduction";
    consumesSource: boolean;
    grossMana: number | null;
    netPerUse: number | null;
    netOnDeployment: number | null;
    nextTurnMainPhase: number | null;
    paybackTurns: number | "conditional" | "unreachable" | null;
    readinessDelay: number | null;
    firstUseManaRequirement: number | null;
    producedColors: string[];
    vulnerableTo: string[];
    battlefieldLandCount: number | null;
    handLandCount: number;
    multiplier: number | null;
    referenceScope: "one-eligible-activation" | "printed-mode";
    eligibleManaSources: Array<{ oracleId: string; copies: number; referenceGross: number | null }>;
    reductionCoverage: {
      eligibleCopies: number;
      nonlandCopies: number;
      coverage: number;
      unknownCopies: number;
      targets: Array<{ oracleId: string; copies: number; genericSaved: number }>;
    } | null;
    untapManaCost: number | null;
  };
  restriction?: {
    contributionOwner?: "deck-restriction" | "attached-or-source-diagnostic";
    kind:
      | "prohibition"
      | "quota"
      | "forced-tax"
      | "attack-tax"
      | "graveyard-replacement"
      | "graveyard-removal"
      | "triggered-counter";
    action: string;
    quota: number | null;
    taxMana: number | null;
    players: string[];
    objectQueries: Array<{ pointer: string; query: Query }>;
    explicitlyOneSided: boolean;
    duration: string;
    exposure: {
      scope: "printed-card-exposure";
      potentiallyAffectedCopies: number;
      unknownCopies: number;
      contributionOwner: "diagnostic-only";
    };
  };
  recursion?: {
    kind: "return-hand" | "return-battlefield" | "cast-from-graveyard" | "play-from-graveyard";
    targetPayment: "none" | "printed-mana";
    repeatable: boolean;
    exileOtherCardsPerUse: number | null;
    minimumDistinctGraveyardCards: number | null;
    sourceExpires: "next-end-step" | "conditional-cleanup" | "while-present" | "one-resolution";
    perTurnRule: "one-per-permanent-type" | "one-land-play" | "declared-limit" | "none-stated";
    triggerStatements: string[];
    targetCosts: Array<{
      oracleId: string;
      copies: number;
      manaToUse: number | null;
      lifeToUse: number | null;
      exileOtherCards: number | null;
      fitsReferenceBudget: boolean | null;
    }>;
    referenceManaBudget: number;
    referenceFeasibleTargetCopies: number;
    referenceUnknownTargetCopies: number;
  };
};
const p = policy.lifecycle,
  colors = ["W", "U", "B", "R", "G", "C"];
const zones = (query: Query) =>
  query.location?.kind === "zone" && query.location.zone
    ? [query.location.zone]
    : query.location?.kind === "zones"
      ? (query.location.zones ?? [])
      : [];
const op = (instruction: Instruction) => String(instruction.operation);
function declaredAbility(raw: unknown, fact: Fact): Ability | null {
  const ability = raw as Ability;
  if (!Array.isArray(ability.instructions)) return null;
  if (
    Array.isArray(ability.queries) &&
    Array.isArray(ability.quantities) &&
    Array.isArray(ability.conditions)
  )
    return ability;
  // The original typed mana primitive predates declaration arrays. Its evidence
  // remains bound to the original definition and source line, without rewriting it.
  if (
    !ability.instructions.every(
      (instruction) =>
        (instruction as unknown as { kind?: string }).kind === "add-mana" &&
        instruction.production?.kind === "fixed",
    )
  )
    return null;
  const face = fact.faces.find((face) => face.faceIndex === ability.origin.faceIndex);
  if (!face) throw new Error("Lifecycle legacy source face missing");
  const statement = ability.origin.lineIndexes
    .map((index) => face.abilityLines.find((line) => line.lineIndex === index)?.text ?? "")
    .join(" ");
  return {
    ...ability,
    queries: [],
    quantities: [],
    conditions: [],
    instructions: ability.instructions.map((instruction) => ({
      ...instruction,
      operation: "add-mana",
      statement,
      queryKeys: [],
      quantityKeys: [],
      duration: "one-shot",
    })),
  };
}
const number = (ability: Ability, instruction: Instruction, fallback: number | null = null) => {
  const values = ability.quantities.filter((quantity) =>
    instruction.quantityKeys.includes(quantity.quantityKey),
  );
  return values.length === 1 && values[0].kind === "constant" && typeof values[0].value === "number"
    ? values[0].value
    : fallback;
};
function fixedMana(costs: Cost[] | undefined) {
  let value = 0;
  for (const cost of costs ?? []) {
    if (cost.kind === "mana" || cost.kind === "hybrid-mana") {
      if (typeof cost.generic !== "number" || !cost.pips) return null;
      value += cost.generic + Object.values(cost.pips).reduce((a, b) => a + b, 0);
      if (cost.kind === "hybrid-mana") {
        if (!cost.hybridSymbols) return null;
        value += cost.hybridSymbols.reduce((sum, symbol) => sum + computeManaCostMv(symbol), 0);
      }
    } else if (
      ![
        "tap-source",
        "sacrifice-source",
        "sacrifice",
        "discard",
        "exile",
        "pay-life",
        "remove-counters",
        "loyalty",
      ].includes(cost.kind)
    )
      return null;
  }
  return value;
}
function output(ability: Ability, instruction: Instruction, input: Input) {
  const production = instruction.production;
  if (!production) return null;
  if (production.kind === "fixed" && production.mana)
    return {
      gross: Object.values(production.mana).reduce((a, b) => a + b, 0),
      colors: colors.filter((color) => (production.mana![color] ?? 0) > 0),
    };
  if (["choose-color", "commander-colors"].includes(production.kind)) {
    const amount = ability.quantities.find(
      (quantity) => quantity.quantityKey === production.amount,
    );
    if (amount?.kind !== "constant" || typeof amount.value !== "number") return null;
    const eligible =
      production.kind === "choose-color"
        ? colors.filter((color) => color !== "C")
        : colors.filter(
            (color) =>
              color !== "C" &&
              input.cardFacts.some(
                (fact) => fact.zone === "command" && fact.colorIdentity.includes(color as never),
              ),
          );
    return { gross: eligible.length ? amount.value : 0, colors: eligible };
  }
  return null;
}
function bindings(input: Input, card: Card, ability: Ability, ai: number): Proof {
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
    throw new Error("Lifecycle profile or definition binding mismatch");
  const face = fact.faces.find((face) => face.faceIndex === ability.origin.faceIndex);
  if (!face || !ability.origin.lineIndexes.length)
    throw new Error("Lifecycle source face or evidence missing");
  const evidenceIds = ability.origin.lineIndexes.map((index) => {
    const line = face.abilityLines.find((line) => line.lineIndex === index);
    if (!line || line.evidence.sourceId !== card.oracleId || line.text !== line.evidence.excerpt)
      throw new Error("Lifecycle source line evidence missing");
    return line.evidence.evidenceId;
  });
  return { fact, face, binding, evidenceIds };
}
function pool(input: Input, sourceId: string, queries: Query[], occupiedSource = true): Pool {
  const eligible = new Map<string, Pool["targets"][number]>();
  let unknownCopies = 0,
    excludedSourceCopies = 0;
  const opponentTargetsUnmodeled = queries.some(
    (query) =>
      query.kind === "objects" &&
      ["any", "opponent", "each-opponent", "target-opponent"].includes(query.perspective ?? ""),
  );
  for (const fact of input.cardFacts) {
    const eligibleQueries = queries.filter(
      (query) =>
        query.kind === "objects" &&
        query.objects &&
        !["opponent", "each-opponent", "target-opponent"].includes(query.perspective ?? ""),
    );
    const results = eligibleQueries.map((query) =>
      matchesSelectorOnCard(query.objects!, fact, {
        sourceOracleId: sourceId,
        zone: zones(query)[0] ?? "battlefield",
        manaValue: fact.manaValue,
      }),
    );
    if (!results.includes(true)) {
      if (results.includes(null)) unknownCopies += fact.quantity;
      continue;
    }
    const excluded = occupiedSource && fact.oracleId === sourceId ? Math.min(1, fact.quantity) : 0,
      copies = fact.quantity - excluded;
    excludedSourceCopies += excluded;
    if (copies > 0)
      eligible.set(fact.oracleId, {
        oracleId: fact.oracleId,
        copies,
        manaValue: fact.manaValue,
        cardTypes: [...fact.faces[0].cardTypes],
      });
  }
  const targets = [...eligible.values()].sort((a, b) => a.oracleId.localeCompare(b.oracleId));
  return {
    scope: "own-deck-potential-not-current-zone",
    eligibleCopies: targets.reduce((n, t) => n + t.copies, 0),
    unknownCopies,
    excludedSourceCopies,
    targets,
    opponentTargetsUnmodeled,
  };
}
const emptyPool = (): Pool => ({
  scope: "own-deck-potential-not-current-zone",
  eligibleCopies: 0,
  unknownCopies: 0,
  excludedSourceCopies: 0,
  targets: [],
  opponentTargetsUnmodeled: false,
});
function vulnerability(types: string[]) {
  return [
    ...(types.includes("Creature") ? ["creature-removal", "creature-wipes"] : []),
    ...(types.includes("Artifact") ? ["artifact-removal"] : []),
    ...(types.includes("Enchantment") ? ["enchantment-removal"] : []),
    ...(types.includes("Land") ? ["land-destruction"] : []),
  ];
}

/** Finite structural references preserve their assumptions and resource pools.
 * They do not claim that a source, target, fuel or trigger has arrived in play. */
export function compileLifecycleRoleModes(
  input: Input,
  projectCurve: (value: CurveInput) => Curve,
  options?: { strictTargetReference: true },
): LifecycleRoleMode[] {
  const selectedPolicy = options?.strictTargetReference ? ROLE_EFFECTIVENESS_V4_POLICY : policy;
  const modes: LifecycleRoleMode[] = [],
    inputHash = hash({
      facts: input.cardFacts,
      profiles: input.intrinsicCapabilities.cards,
      policy: selectedPolicy,
    }),
    byOracle = new Map(input.cardFacts.map((fact) => [fact.oracleId, fact]));
  const create = (
    card: Card,
    ability: Ability,
    ai: number,
    ii: number,
    category: LifecycleRoleMode["category"],
    kind: string,
  ) => {
    const proof = bindings(input, card, ability, ai),
      printed =
        proof.face.hasVariableMana ||
        (!proof.face.manaCost && !proof.face.cardTypes.includes("Land"))
          ? null
          : computeManaCostMv(proof.face.manaCost),
      mode: LifecycleRoleMode = {
        schemaVersion: options?.strictTargetReference
          ? "LifecycleRoleMode@2"
          : "LifecycleRoleMode@1",
        policyVersion: selectedPolicy.version,
        modeId:
          "lifecycle-mode:" +
          hash({
            oracleId: card.oracleId,
            profileHash: card.profileHash,
            definitionId: proof.binding.definitionId,
            ii,
            category,
            kind,
            policy: selectedPolicy.version,
          }),
        inputHash,
        category,
        oracleId: card.oracleId,
        faceIndex: proof.face.faceIndex,
        definitionId: proof.binding.definitionId,
        locator: "/abilities/" + ai + "/instructions/" + ii,
        profileHash: card.profileHash,
        evidenceIds: proof.evidenceIds,
        ruleNumbers: [...new Set(ability.ruleNumbers)].sort(),
        instructionLocators: ["/abilities/" + ai + "/instructions/" + ii],
        exclusiveGroup:
          card.oracleId + ":" + (ability.kind === "spell" ? "cast" : "/abilities/" + ai),
        sourceScope: ability.functionScope,
        conditions: ability.conditions,
        events: ability.events ?? [],
        limit: ability.limit ?? null,
        deploymentMana: printed,
        activationMana: ability.kind === "activated" ? fixedMana(ability.costs) : 0,
        activationCosts: ability.costs ?? [],
        instant:
          proof.face.cardTypes.includes("Instant") ||
          proof.fact.keywords.includes("Flash") ||
          ability.activationTiming === "priority",
        alternativePayments: [],
        additionalCosts: [],
        targetPool: emptyPool(),
        availability: "conditional",
        status: "reference-evaluated",
        requiredContext: ["source-access-and-payment"],
        reasonCodes: [],
        referenceAssumptions: [p.referenceScope, "target-and-fuel-arrival-not-modeled"],
        values: [],
      };
    for (const [bi, raw] of card.profile.abilities.entries()) {
      const other = raw as unknown as Ability;
      if (
        other.origin.faceIndex !== mode.faceIndex ||
        !Array.isArray(other.instructions) ||
        !Array.isArray(other.queries)
      )
        continue;
      for (const [ji, instruction] of other.instructions.entries()) {
        if (
          op(instruction) === "cast-permission" &&
          /as though.*flash|any time.*instant/i.test(instruction.statement)
        ) {
          mode.instant = true;
          mode.requiredContext.push("conditional-cast-timing");
        }
        if (op(instruction) === "alternative-cost") {
          const bound = bindings(input, card, other, bi);
          mode.alternativePayments.push({
            definitionId: bound.binding.definitionId,
            pointer: "/abilities/" + bi,
            statement: instruction.statement,
            evidenceIds: bound.evidenceIds,
            conditions: other.conditions,
            queries: other.queries,
            quantities: other.quantities,
          });
        }
        if (
          op(instruction) === "additional-cost" ||
          (other.kind === "static" && ["discard", "sacrifice", "exile"].includes(op(instruction)))
        ) {
          const bound = bindings(input, card, other, bi),
            queries = other.queries.filter(
              (query) => instruction.queryKeys.includes(query.queryKey) && query.kind === "objects",
            );
          mode.additionalCosts.push({
            definitionId: bound.binding.definitionId,
            locator: "/abilities/" + bi + "/instructions/" + ji,
            statement: instruction.statement,
            evidenceIds: bound.evidenceIds,
            pool: queries.length ? pool(input, card.oracleId, queries) : null,
          });
          if (other.kind === "static" && op(instruction) === "discard")
            mode.requiredContext.push("entry-payment");
        }
      }
    }
    if (ability.kind === "triggered") mode.requiredContext.push("trigger-occurrence");
    if (ability.conditions.length) mode.requiredContext.push("ability-conditions");
    return { mode, ...proof };
  };
  function value(
    mode: LifecycleRoleMode,
    channel: RoleChannel,
    quality: number,
    scope = 1,
    mana: number | null = mode.deploymentMana === null || mode.activationMana === null
      ? null
      : mode.deploymentMana + mode.activationMana,
    repeatable = false,
  ) {
    if (mana === null) {
      mode.status = "unquantified";
      mode.reasonCodes.push("unquantified-payment");
      return;
    }
    const factors = {
      mana,
      scope,
      quality: mode.availability === "known-unavailable" ? 0 : quality,
      repeatable,
      instant: mode.instant,
    };
    mode.values.push({ channel, factors, baseEffectiveness: evaluateRoleUnits(channel, factors) });
  }
  function save(mode: LifecycleRoleMode) {
    mode.requiredContext = [...new Set(mode.requiredContext)].sort();
    mode.reasonCodes = [...new Set(mode.reasonCodes)].sort();
    modes.push(mode);
    if (modes.length > p.maximumModes)
      throw new Error("Lifecycle role mode budget exceeded; no partial catalog");
  }
  function recursionPool(card: Card, ability: Ability, queries: Query[], mode: LifecycleRoleMode) {
    if (!options?.strictTargetReference) return pool(input, card.oracleId, queries);
    const projected = queries.map((query) => {
      if (
        query.selection !== "enchanted-object" ||
        !query.objects?.anyOf.some((branch) =>
          branch.allOf.some(
            (predicate) =>
              predicate.kind === "source-relation" && predicate.value === "enchanted-object",
          ),
        )
      )
        return query;
      const candidates = card.profile.abilities.flatMap((raw, ai) => {
        const other = raw as unknown as Ability;
        if (other.origin.faceIndex !== ability.origin.faceIndex || !other.queries) return [];
        return other.queries.flatMap((target, qi) =>
          other.instructions.some(
            (instruction) =>
              instruction.operation === "keyword" &&
              instruction.keyword === "enchant" &&
              instruction.queryKeys.includes(target.queryKey),
          ) &&
          target.objects &&
          zones(target).includes("graveyard") &&
          target.perspective === query.perspective
            ? [{ other, ai, target, qi }]
            : [],
        );
      });
      if (candidates.length !== 1) return query;
      const chosen = candidates[0],
        proof = bindings(input, card, chosen.other, chosen.ai),
        stripped = query.objects.anyOf.map((branch) => ({
          allOf: branch.allOf.filter(
            (predicate) =>
              !(predicate.kind === "source-relation" && predicate.value === "enchanted-object"),
          ),
        }));
      const objects: SelectorAst = {
        anyOf: chosen.target.objects!.anyOf.flatMap((branch) =>
          stripped.map((other) => ({ allOf: [...branch.allOf, ...other.allOf] })),
        ),
      };
      (mode.targetPoolBindings ??= []).push({
        definitionId: proof.binding.definitionId,
        queryPointer: "/abilities/" + chosen.ai + "/queries/" + chosen.qi,
        evidenceIds: proof.evidenceIds,
        projection: "potential-enchant-eligibility-not-attachment",
      });
      mode.requiredContext.push("actual-linked-enchanted-target");
      mode.ruleNumbers = [...new Set([...mode.ruleNumbers, ...chosen.other.ruleNumbers])].sort();
      return { ...query, objects };
    });
    return pool(input, card.oracleId, projected);
  }
  const grossForFact = (fact: Fact) => {
    const card = input.intrinsicCapabilities.cards.find((card) => card.oracleId === fact.oracleId);
    const outputs = (card?.profile.abilities ?? []).flatMap((raw) => {
      const ability = raw as unknown as Ability;
      return (ability.instructions ?? []).flatMap((instruction) =>
        instruction.production ? [output(ability, instruction, input)?.gross ?? null] : [],
      );
    });
    if (outputs.some((value) => value !== null))
      return Math.max(...outputs.filter((value): value is number => value !== null));
    if (fact.faces[0].cardTypes.includes("Land") && fact.producedMana.length) return 1;
    return null;
  };
  for (const card of input.intrinsicCapabilities.cards)
    for (const [ai, raw] of card.profile.abilities.entries()) {
      const fact = byOracle.get(card.oracleId);
      if (!fact) throw new Error("Lifecycle card facts missing");
      const ability = declaredAbility(raw, fact);
      if (!ability) continue;
      const face = fact.faces.find((face) => face.faceIndex === ability.origin.faceIndex);
      if (!face) throw new Error("Lifecycle source face missing");
      const landSearch = ability.instructions.findIndex(
        (instruction) =>
          op(instruction) === "search" &&
          ability.queries.some(
            (query) =>
              instruction.queryKeys.includes(query.queryKey) &&
              query.objects?.anyOf.some((branch) =>
                branch.allOf.some(
                  (predicate) => predicate.kind === "card-type" && predicate.value === "Land",
                ),
              ),
          ),
      );
      if (landSearch >= 0) {
        const search = ability.instructions[landSearch],
          queries = ability.queries.filter(
            (query) =>
              search.queryKeys.includes(query.queryKey) && zones(query).includes("library"),
          ),
          landMoves = ability.instructions
            .map((instruction, index) => ({ instruction, index }))
            .filter(
              ({ instruction }) =>
                op(instruction) === "move-zone" &&
                instruction.queryKeys.some((key) =>
                  queries.some((query) => query.queryKey === key),
                ) &&
                /\b(?:onto|to) the battlefield\b/i.test(instruction.statement),
            );
        if (landMoves.length) {
          const { mode } = create(card, ability, ai, landSearch, "acceleration", "land-search"),
            targets = pool(input, card.oracleId, queries),
            count = number(ability, landMoves[0].instruction, 1),
            handMoves = ability.instructions.filter(
              (instruction) =>
                op(instruction) === "move-zone" &&
                instruction.queryKeys.some((key) =>
                  queries.some((query) => query.queryKey === key),
                ) &&
                /\bhand\b/i.test(instruction.statement),
            ),
            tapped =
              ability.instructions.some((instruction) => op(instruction) === "enter-tapped") ||
              landMoves.some(
                ({ instruction }) =>
                  /\btapped\b/i.test(instruction.statement) &&
                  !/does not.*tapped/i.test(instruction.statement),
              );
          mode.targetPool = targets;
          mode.instructionLocators = ability.instructions.map(
            (_, i) => "/abilities/" + ai + "/instructions/" + i,
          );
          const actual = count === null ? null : Math.min(count, targets.eligibleCopies);
          if (actual === 0 && !targets.unknownCopies) mode.availability = "known-unavailable";
          const curve =
            mode.deploymentMana === null || actual === null
              ? null
              : projectCurve({
                  deploymentMana: mode.deploymentMana,
                  activationMana: mode.activationMana ?? 0,
                  grossMana: actual,
                  consumesSource: false,
                  tapRequired: true,
                  creature: false,
                  haste: false,
                  entersTapped: tapped,
                  untapsNormally: true,
                });
          mode.ramp = {
            kind: "land-search",
            consumesSource: ability.kind === "spell",
            grossMana: actual,
            netPerUse: curve?.netPerUse ?? null,
            netOnDeployment: curve?.netOnDeployment ?? null,
            nextTurnMainPhase: curve?.nextTurnMainPhase ?? null,
            paybackTurns: curve?.paybackTurns ?? null,
            readinessDelay: tapped ? 1 : 0,
            firstUseManaRequirement: mode.deploymentMana,
            producedColors: [
              ...new Set(
                targets.targets.flatMap((target) => byOracle.get(target.oracleId)!.producedMana),
              ),
            ].sort(),
            vulnerableTo: ["land-destruction"],
            battlefieldLandCount: actual,
            handLandCount: Math.min(
              handMoves.reduce(
                (sum, instruction) => sum + (number(ability, instruction, 1) ?? 0),
                0,
              ),
              Math.max(0, targets.eligibleCopies - (actual ?? 0)),
            ),
            multiplier: null,
            referenceScope: "printed-mode",
            eligibleManaSources: [],
            reductionCoverage: null,
            untapManaCost: null,
          };
          mode.requiredContext.push("actual-search-target-and-entry-state");
          value(mode, "sustained-ramp", (actual ?? 0) * p.ramp.land);
          save(mode);
        }
      }
      for (const [ii, instruction] of ability.instructions.entries()) {
        const operation = op(instruction),
          queries = ability.queries.filter((query) =>
            instruction.queryKeys.includes(query.queryKey),
          ),
          locator = "/abilities/" + ai + "/instructions/" + ii;
        if (instruction.production && !face.cardTypes.includes("Land")) {
          const { mode } = create(card, ability, ai, ii, "acceleration", "fixed-mana"),
            produced = output(ability, instruction, input),
            tap = (ability.costs ?? []).some((cost) => cost.kind === "tap-source"),
            consumes =
              ability.kind === "spell" ||
              (ability.costs ?? []).some(
                (cost) =>
                  cost.kind === "sacrifice-source" ||
                  (cost.kind === "sacrifice" &&
                    ability.queries.some(
                      (query) => query.queryKey === cost.queryKey && query.selection === "source",
                    )),
              ),
            text = face.oracleText ?? "",
            entersTapped = /\benters?(?: the battlefield)? tapped\b/i.test(text),
            normalUntap = !/\b(?:doesn't|does not) untap during your untap step\b/i.test(text),
            creature = face.cardTypes.includes("Creature"),
            haste = fact.keywords.includes("Haste"),
            curve =
              mode.deploymentMana === null || mode.activationMana === null || !produced
                ? null
                : projectCurve({
                    deploymentMana: mode.deploymentMana,
                    activationMana: mode.activationMana,
                    grossMana: produced.gross,
                    consumesSource: consumes,
                    tapRequired: tap,
                    creature,
                    haste,
                    entersTapped,
                    untapsNormally: normalUntap,
                  });
          if (
            mode.additionalCosts.some(
              (cost) =>
                cost.pool && cost.pool.eligibleCopies === 0 && cost.pool.unknownCopies === 0,
            )
          )
            mode.availability = "known-unavailable";
          mode.ramp = {
            kind: "fixed-mana",
            consumesSource: consumes,
            grossMana: produced?.gross ?? null,
            netPerUse: curve?.netPerUse ?? null,
            netOnDeployment: curve?.netOnDeployment ?? null,
            nextTurnMainPhase: curve?.nextTurnMainPhase ?? null,
            paybackTurns: curve?.paybackTurns ?? null,
            readinessDelay: tap && (entersTapped || (creature && !haste)) ? 1 : 0,
            firstUseManaRequirement:
              mode.deploymentMana === null || mode.activationMana === null
                ? null
                : mode.deploymentMana + mode.activationMana,
            producedColors: produced?.colors ?? [],
            vulnerableTo: vulnerability(face.cardTypes),
            battlefieldLandCount: 0,
            handLandCount: 0,
            multiplier: null,
            referenceScope: "printed-mode",
            eligibleManaSources: [],
            reductionCoverage: null,
            untapManaCost: !normalUntap
              ? Number(/\bpay\s*\{(\d+)\}/i.exec(text)?.[1] ?? NaN) || null
              : null,
          };
          if (!normalUntap) mode.requiredContext.push("nonstandard-untap");
          if (creature && tap && !haste) mode.requiredContext.push("continuous-control-or-haste");
          if (!curve) {
            mode.status = "unquantified";
            mode.reasonCodes.push("unquantified-production-or-payment");
          } else {
            const quality = creature ? p.ramp.creature : p.ramp.artifact,
              expense = mode.additionalCosts.length ? p.ramp.additionalCard : 1;
            if (!consumes && curve.nextTurnMainPhase !== null)
              value(
                mode,
                "sustained-ramp",
                Math.max(0, curve.nextTurnMainPhase) * quality * expense,
              );
            if (curve.netOnDeployment > 0)
              value(mode, "burst-ramp", curve.netOnDeployment * expense);
          }
          save(mode);
        }
        if (operation === "cost-reduction") {
          const { mode } = create(card, ability, ai, ii, "acceleration", "cost-reduction"),
            amount = number(ability, instruction),
            nonlands = input.cardFacts.filter(
              (target) => !target.faces[0].cardTypes.includes("Land"),
            ),
            targets: Array<{ oracleId: string; copies: number; genericSaved: number }> = [];
          let unknownCopies = 0;
          for (const target of nonlands) {
            if (target.oracleId === card.oracleId) continue;
            const match = queries
              .filter((query) => query.objects)
              .map((query) =>
                matchesSelectorOnCard(query.objects!, target, {
                  sourceOracleId: card.oracleId,
                  zone: "stack",
                  manaValue: target.manaValue,
                }),
              );
            if (match.includes(null) && !match.includes(true)) {
              unknownCopies += target.quantity;
              continue;
            }
            if (!match.includes(true)) continue;
            if (amount === null || target.faces.length !== 1 || target.faces[0].hasVariableMana) {
              unknownCopies += target.quantity;
              continue;
            }
            const genericSaved = Math.min(
              amount,
              parseManaCostV2(target.faces[0].manaCost).effectiveGeneric,
            );
            if (genericSaved > 0)
              targets.push({ oracleId: target.oracleId, copies: target.quantity, genericSaved });
          }
          const eligibleCopies = targets.reduce((n, t) => n + t.copies, 0),
            nonlandCopies = nonlands.reduce((n, t) => n + t.quantity, 0),
            coverage = nonlandCopies ? eligibleCopies / nonlandCopies : 0;
          mode.ramp = {
            kind: "cost-reduction",
            consumesSource: false,
            grossMana: null,
            netPerUse: null,
            netOnDeployment: null,
            nextTurnMainPhase: null,
            paybackTurns: null,
            readinessDelay: 0,
            firstUseManaRequirement: mode.deploymentMana,
            producedColors: [],
            vulnerableTo: vulnerability(face.cardTypes),
            battlefieldLandCount: 0,
            handLandCount: 0,
            multiplier: null,
            referenceScope: "printed-mode",
            eligibleManaSources: [],
            reductionCoverage: { eligibleCopies, nonlandCopies, coverage, unknownCopies, targets },
            untapManaCost: null,
          };
          mode.requiredContext.push("matching-spell-and-generic-payment");
          if (unknownCopies) {
            mode.status = "partial-reference";
            mode.reasonCodes.push("unquantified-reduction-targets");
          }
          if (!eligibleCopies && !unknownCopies) mode.availability = "known-unavailable";
          value(
            mode,
            "sustained-ramp",
            targets.reduce((n, t) => n + t.genericSaved * t.copies, 0) / Math.max(1, nonlandCopies),
          );
          save(mode);
        }
        if (
          operation === "replacement-effect" &&
          /\b(?:twice|double|triple|as much)\b.*\bmana\b|\bmana\b.*\b(?:twice|double|triple|as much)\b/i.test(
            instruction.statement,
          )
        ) {
          const { mode } = create(card, ability, ai, ii, "acceleration", "mana-multiplier"),
            multiplier = number(ability, instruction),
            eligible = input.cardFacts
              .filter(
                (target) =>
                  target.oracleId !== card.oracleId &&
                  queries.some(
                    (query) =>
                      query.objects &&
                      matchesSelectorOnCard(query.objects, target, {
                        sourceOracleId: card.oracleId,
                        zone: "battlefield",
                        manaValue: target.manaValue,
                      }) === true,
                  ),
              )
              .map((target) => ({
                oracleId: target.oracleId,
                copies: target.quantity,
                referenceGross: grossForFact(target),
              }))
              .filter(
                (target) =>
                  target.referenceGross !== null ||
                  byOracle.get(target.oracleId)!.producedMana.length > 0,
              ),
            known = eligible.filter((target) => target.referenceGross !== null),
            mean =
              known.reduce((n, t) => n + t.copies * t.referenceGross!, 0) /
              Math.max(
                1,
                known.reduce((n, t) => n + t.copies, 0),
              );
          mode.ramp = {
            kind: "mana-multiplier",
            consumesSource: false,
            grossMana: multiplier === null ? null : mean * multiplier,
            netPerUse: multiplier === null ? null : mean * (multiplier - 1),
            netOnDeployment: null,
            nextTurnMainPhase: null,
            paybackTurns: null,
            readinessDelay: 0,
            firstUseManaRequirement: mode.deploymentMana,
            producedColors: [],
            vulnerableTo: vulnerability(face.cardTypes),
            battlefieldLandCount: 0,
            handLandCount: 0,
            multiplier,
            referenceScope: "one-eligible-activation",
            eligibleManaSources: eligible,
            reductionCoverage: null,
            untapManaCost: null,
          };
          mode.requiredContext.push("remaining-mana-source-state");
          if (multiplier === null || !eligible.length) {
            if (!eligible.length) mode.availability = "known-unavailable";
            if (multiplier === null) {
              mode.status = "unquantified";
              mode.reasonCodes.push("unquantified-mana-multiplier");
            }
          }
          if (known.length < eligible.length) {
            mode.status = "partial-reference";
            mode.reasonCodes.push("variable-mana-sources");
          }
          value(
            mode,
            "sustained-ramp",
            multiplier === null ? 0 : Math.max(0, mean * (multiplier - 1)),
          );
          save(mode);
        }
        const actionMap: Record<string, string> = {
          "cast-restriction": "cast",
          "activation-restriction": "activate",
          "search-restriction": "search",
          "draw-restriction": "draw",
          "attack-restriction": "attack",
          "untap-restriction": "untap",
          "land-play-restriction": "play-land",
          "cost-increase": "cast",
        };
        if (
          operation === "continuous-rule-modification" &&
          /activated abilities .*can(?:not|'t) be activated/i.test(instruction.statement) &&
          queries.some((query) => query.kind === "objects" && query.objects)
        )
          actionMap[operation] = "activate";
        const graveReplacement =
            operation === "replacement-effect" &&
            /would[^.]*graveyard[^.]*exile[^.]*instead/i.test(instruction.statement),
          graveRemoval =
            operation === "move-zone" &&
            /^Exile\b/i.test(instruction.statement) &&
            queries.some((query) => zones(query).includes("graveyard")),
          castCounter =
            operation === "counter" &&
            ability.kind === "triggered" &&
            (ability.events ?? []).some((event) => event.kind === "spell-cast");
        if (actionMap[operation] || graveReplacement || graveRemoval || castCounter) {
          const { mode } = create(card, ability, ai, ii, "restriction", operation),
            text = instruction.statement,
            constants = ability.quantities.filter(
              (quantity) =>
                instruction.quantityKeys.includes(quantity.quantityKey) &&
                quantity.kind === "constant" &&
                typeof quantity.value === "number",
            ),
            quota =
              /more than|only one|one spell each turn|top .*cards/i.test(text) && constants.length
                ? constants[0].value!
                : null,
            tax = Number(/\{(\d+)\}/.exec(text)?.[1] ?? NaN),
            attack = actionMap[operation] === "attack",
            kind: NonNullable<LifecycleRoleMode["restriction"]>["kind"] = graveReplacement
              ? "graveyard-replacement"
              : graveRemoval
                ? "graveyard-removal"
                : castCounter
                  ? "triggered-counter"
                  : attack && /\bunless\b/i.test(text)
                    ? "attack-tax"
                    : operation === "cost-increase" || /costs? .*more to cast/i.test(text)
                      ? "forced-tax"
                      : quota !== null
                        ? "quota"
                        : "prohibition",
            players = [
              ...new Set(
                queries.flatMap((query) =>
                  query.kind === "players" && query.players
                    ? [query.players]
                    : query.perspective
                      ? [query.perspective]
                      : [],
                ),
              ),
            ],
            oneSided =
              (attack && /attack you\b/i.test(text)) ||
              (players.length > 0 &&
                players.every((player) =>
                  ["opponent", "each-opponent", "target-opponent"].includes(player),
                )),
            objectQueries = queries.filter((query) => query.kind === "objects" && query.objects),
            action = graveReplacement
              ? "graveyard-entry"
              : graveRemoval
                ? "graveyard-resources"
                : (actionMap[operation] ?? "cast");
          let affected = 0,
            unknown = 0;
          if (!oneSided)
            for (const target of input.cardFacts) {
              if (action === "cast" && target.faces[0].cardTypes.includes("Land")) continue;
              if (
                action === "activate" &&
                !input.intrinsicCapabilities.cards
                  .find((card) => card.oracleId === target.oracleId)
                  ?.profile.abilities.some((ability) => ability.kind === "activated")
              )
                continue;
              const results = objectQueries.map((query) =>
                matchesSelectorOnCard(query.objects!, target, {
                  sourceOracleId: card.oracleId,
                  zone: zones(query)[0] ?? "battlefield",
                  manaValue: target.manaValue,
                }),
              );
              if (!results.length || results.includes(true)) affected += target.quantity;
              else if (results.includes(null)) unknown += target.quantity;
            }
          mode.restriction = {
            kind,
            action,
            quota,
            taxMana: Number.isFinite(tax) ? tax : null,
            players,
            objectQueries: objectQueries.map((query) => ({
              pointer: "/abilities/" + ai + "/queries/" + ability.queries.indexOf(query),
              query,
            })),
            explicitlyOneSided: oneSided,
            duration: instruction.duration,
            exposure: {
              scope: "printed-card-exposure",
              potentiallyAffectedCopies: affected,
              unknownCopies: unknown,
              contributionOwner: "diagnostic-only",
            },
          };
          const restricted = objectQueries.some((query) =>
              query.objects!.anyOf.some((branch) =>
                branch.allOf.some(
                  (predicate) => !["object-kind", "any-object"].includes(predicate.kind),
                ),
              ),
            ),
            quality =
              p.restriction[kind] *
              (oneSided ? p.restriction.opponentsOnly : 1) *
              (restricted ? p.restriction.typeRestricted : 1) *
              (ability.conditions.length ? p.restriction.conditional : 1);
          mode.requiredContext.push(
            "affected-action-occurs",
            "accepted-self-conflict-owned-separately",
          );
          value(mode, "stax", quality, 1, mode.deploymentMana);
          if (options?.strictTargetReference) {
            const local =
              objectQueries.length > 0 &&
              objectQueries.every((query) =>
                ["source", "enchanted-object", "referenced-object", "created-object"].includes(
                  query.selection ?? "",
                ),
              );
            mode.restriction.contributionOwner = local
              ? "attached-or-source-diagnostic"
              : "deck-restriction";
            if (local) mode.values = [];
          }
          save(mode);
        }
        const graveQueries = queries.filter(
          (query) => query.kind === "objects" && zones(query).includes("graveyard"),
        );
        const timingOnlyPermission =
          options?.strictTargetReference &&
          operation === "cast-permission" &&
          /as though.*flash|any time.*instant/i.test(instruction.statement) &&
          !/\bfrom (?:your |a |the )?graveyard\b/i.test(instruction.statement) &&
          graveQueries.some((query) => query.selection === "source" && zones(query).length > 1);
        if (
          graveQueries.length &&
          !timingOnlyPermission &&
          (["cast-permission", "play-permission"].includes(operation) ||
            (operation === "move-zone" &&
              /\b(?:return|put)\b[^.]*\b(?:hand|battlefield)\b/i.test(instruction.statement)))
        ) {
          const kind: NonNullable<LifecycleRoleMode["recursion"]>["kind"] =
              operation === "cast-permission"
                ? "cast-from-graveyard"
                : operation === "play-permission"
                  ? "play-from-graveyard"
                  : /\bhand\b/i.test(instruction.statement)
                    ? "return-hand"
                    : "return-battlefield",
            { mode } = create(card, ability, ai, ii, "recursion", kind),
            targets = recursionPool(card, ability, graveQueries, mode),
            cast = kind === "cast-from-graveyard" || kind === "play-from-graveyard",
            allAbilities = card.profile.abilities as unknown as Ability[],
            escapeClause = allAbilities
              .flatMap((other) =>
                (other.instructions ?? []).map((instruction) => ({ other, instruction })),
              )
              .find(
                (row) =>
                  op(row.instruction) === "alternative-cost" &&
                  /exil(?:e|ing) .*other cards? from your graveyard/i.test(
                    row.instruction.statement,
                  ),
              ),
            fuel = escapeClause ? number(escapeClause.other, escapeClause.instruction) : 0,
            free = /without paying.*mana cost/i.test(instruction.statement),
            targetPayment = cast && !free ? "printed-mana" : "none",
            occupied = 1,
            totalPotential = input.cardFacts.reduce((n, t) => n + t.quantity, 0) - occupied,
            repeatable =
              ability.kind === "static" ||
              (ability.kind === "activated" &&
                !(ability.costs ?? []).some((cost) =>
                  ["sacrifice-source", "sacrifice", "exile", "discard"].includes(cost.kind),
                )) ||
              (ability.kind === "triggered" &&
                (ability.events ?? []).some(
                  (event) => event.kind !== "zone-change" && !/\benters?\b/i.test(event.statement),
                )),
            sourceExpires: NonNullable<LifecycleRoleMode["recursion"]>["sourceExpires"] =
              ability.kind === "spell"
                ? "one-resolution"
                : allAbilities.some(
                      (other) =>
                        (other.events ?? []).some((event) => /end step/i.test(event.statement)) &&
                        (other.instructions ?? []).some(
                          (instruction) =>
                            op(instruction) === "sacrifice" &&
                            other.queries.some(
                              (query) =>
                                instruction.queryKeys.includes(query.queryKey) &&
                                query.selection === "source",
                            ),
                        ),
                    )
                  ? "next-end-step"
                  : /cleanup/i.test(face.oracleText ?? "")
                    ? "conditional-cleanup"
                    : "while-present",
            perType = /each permanent type/i.test(
              instruction.statement + graveQueries.map((query) => query.qualifier ?? "").join(" "),
            ),
            targetCosts: NonNullable<LifecycleRoleMode["recursion"]>["targetCosts"] =
              targets.targets.map((target) => {
                const targetFact = byOracle.get(target.oracleId)!,
                  manaToUse =
                    targetPayment === "printed-mana" &&
                    !targetFact.faces[0].cardTypes.includes("Land")
                      ? targetFact.faces.length === 1 && !targetFact.faces[0].hasVariableMana
                        ? computeManaCostMv(targetFact.faces[0].manaCost)
                        : null
                      : 0,
                  lifeLoss = (ability.instructions ?? []).find(
                    (instruction) =>
                      ["lose-life", "pay-life"].includes(op(instruction)) &&
                      instruction.queryKeys.some((key) =>
                        graveQueries.some((query) => query.queryKey === key),
                      ),
                  ),
                  lifeToUse = lifeLoss ? targetFact.manaValue : 0,
                  sourceMana = ability.kind === "spell" ? mode.deploymentMana : mode.activationMana;
                return {
                  oracleId: target.oracleId,
                  copies: target.copies,
                  manaToUse:
                    manaToUse === null || sourceMana === null ? null : manaToUse + sourceMana,
                  lifeToUse,
                  exileOtherCards: fuel,
                  fitsReferenceBudget:
                    manaToUse === null || sourceMana === null || fuel === null
                      ? null
                      : manaToUse + sourceMana <= p.referenceManaBudget &&
                        lifeToUse < p.referenceLife &&
                        totalPotential >= 1 + fuel,
                };
              });
          mode.targetPool = targets;
          mode.recursion = {
            kind,
            targetPayment,
            repeatable,
            exileOtherCardsPerUse: fuel,
            minimumDistinctGraveyardCards: fuel === null ? null : 1 + fuel,
            sourceExpires,
            perTurnRule: perType
              ? "one-per-permanent-type"
              : kind === "play-from-graveyard"
                ? "one-land-play"
                : ability.limit && JSON.stringify(ability.limit) !== '{"kind":"none-stated"}'
                  ? "declared-limit"
                  : "none-stated",
            triggerStatements: (ability.events ?? []).map((event) => event.statement),
            targetCosts,
            referenceManaBudget: p.referenceManaBudget,
            referenceFeasibleTargetCopies: targetCosts
              .filter((target) => target.fitsReferenceBudget)
              .reduce((n, t) => n + t.copies, 0),
            referenceUnknownTargetCopies: targetCosts
              .filter((target) => target.fitsReferenceBudget === null)
              .reduce((n, t) => n + t.copies, 0),
          };
          mode.requiredContext.push("actual-graveyard-target", "actual-use-resources");
          if (fuel) mode.requiredContext.push("distinct-graveyard-fuel-excluding-target");
          if (perType) mode.requiredContext.push("one-type-assignment-per-card");
          if (sourceExpires === "next-end-step") mode.requiredContext.push("source-before-expiry");
          if (
            (!targets.eligibleCopies &&
              !targets.unknownCopies &&
              !targets.opponentTargetsUnmodeled) ||
            (fuel !== null && totalPotential < 1 + fuel)
          )
            mode.availability = "known-unavailable";
          if (
            targets.unknownCopies ||
            fuel === null ||
            mode.recursion.referenceUnknownTargetCopies
          ) {
            mode.status = "partial-reference";
            mode.reasonCodes.push("unquantified-recursion-target-or-payment");
          }
          const available = targetCosts.filter((target) => target.fitsReferenceBudget),
            best = (
              available.length
                ? available
                : targetCosts.filter((target) => target.manaToUse !== null)
            ).toSorted(
              (a, b) =>
                (a.manaToUse ?? Infinity) - (b.manaToUse ?? Infinity) ||
                a.lifeToUse! - b.lifeToUse!,
            )[0],
            ordinary =
              mode.deploymentMana === null || mode.activationMana === null
                ? null
                : mode.deploymentMana + mode.activationMana,
            quality =
              (p.recursion[kind] *
                (graveQueries.some((query) =>
                  query.objects?.anyOf.some((branch) =>
                    branch.allOf.some(
                      (predicate) => !["object-kind", "any-object"].includes(predicate.kind),
                    ),
                  ),
                )
                  ? p.recursion.typeRestricted
                  : 1) *
                (fuel ? p.recursion.exileCardCost : 1)) /
              (1 + (best?.lifeToUse ?? 0) / p.recursion.lifeCostScale);
          if (!available.length && mode.availability !== "known-unavailable")
            mode.requiredContext.push("use-outside-reference-budget");
          value(
            mode,
            "recursion",
            quality,
            1,
            ordinary === null ||
              (targetPayment === "printed-mana" &&
                !best &&
                mode.availability !== "known-unavailable")
              ? null
              : ordinary +
                  (targetPayment === "printed-mana" && best
                    ? best.manaToUse! -
                      (ability.kind === "spell"
                        ? (mode.deploymentMana ?? 0)
                        : (mode.activationMana ?? 0))
                    : 0),
            repeatable,
          );
          if (
            options?.strictTargetReference &&
            (fuel === null ||
              (!targets.eligibleCopies &&
                (targets.unknownCopies > 0 || targets.opponentTargetsUnmodeled)))
          ) {
            mode.status = "unquantified";
            mode.reasonCodes.push(
              fuel === null
                ? "unquantified-mandatory-recursion-fuel"
                : targets.unknownCopies
                  ? "unknown-own-target-pool"
                  : "opponent-target-pool-unmodeled",
            );
            mode.values = [];
          }
          save(mode);
        }
      }
    }
  return modes.sort((a, b) => a.modeId.localeCompare(b.modeId));
}
