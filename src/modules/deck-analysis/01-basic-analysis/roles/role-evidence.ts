import { ROLE_EFFECTIVENESS_V8_POLICY } from "./role-effectiveness-policy";
import { ROLE_EFFECTIVENESS_V7_POLICY } from "./role-effectiveness-policy";
import { projectTutorUseFacts } from "./tutor-use-facts";
import {
  compileDrawTriggerFactors,
  compileDrawTriggerFactorsV2,
  compileDrawTriggerFactorsV3,
  compileDrawTriggerFactorsV4,
} from "./draw/draw-trigger-factors";
import { compileDrawScalingReferences } from "./draw/draw-scaling-reference";
import {
  projectProtectionModes,
  projectProtectionModesV2,
  PROTECTION_ATTACHMENT_PROJECTION_POLICY,
  type ProtectionMode,
} from "./modes/protection-modes";
import {
  projectStackInteractionModes,
  type StackInteractionMode,
} from "./modes/stack-interaction-modes";
import { compileLifecycleRoleModes, type LifecycleRoleMode } from "./modes/lifecycle-role-modes";
export { projectStackInteractionModes } from "./modes/stack-interaction-modes";
export function projectLifecycleRoleModes(
  basic: Pick<RoleInputs, "cardFacts" | "intrinsicCapabilities">,
  options?: { strictTargetReference: true },
) {
  return compileLifecycleRoleModes(basic, projectManaOutput, options);
}
import { projectDrawHandAccounting } from "./draw/draw-hand-accounting";
import {
  projectResourceAccessModes,
  projectTopLibraryAccessModes,
} from "./modes/resource-access-modes";
import { z } from "zod";
import { projectInteractionModes, type InteractionMode } from "./modes/interaction-modes";
import { computeManaCostMv, parseManaCostV2 } from "../mana-v2";
import {
  ROLE_EFFECTIVENESS_POLICY,
  ROLE_EFFECTIVENESS_V2_POLICY,
  ROLE_EFFECTIVENESS_V3_POLICY,
  ROLE_EFFECTIVENESS_V4_POLICY,
  ROLE_EFFECTIVENESS_V5_POLICY,
  ROLE_EFFECTIVENESS_V6_POLICY,
  evaluateRoleUnits,
  type RoleChannel,
  type RoleUnitFactors,
} from "./role-effectiveness-policy";
import type { BasicAnalysisHandoffV7, BoundSearchPoolInput } from "../basic-v2";

type RoleInputs = Pick<BasicAnalysisHandoffV7, "cardFacts" | "intrinsicCapabilities"> & {
  staticSearchPools: BoundSearchPoolInput[];
  capabilityFeatures: Pick<BasicAnalysisHandoffV7["capabilityFeatures"], "roles"> &
    Partial<Pick<BasicAnalysisHandoffV7["capabilityFeatures"], "costReductions">>;
};

type Role = BasicAnalysisHandoffV7["capabilityFeatures"]["roles"][number];
type Ability =
  BasicAnalysisHandoffV7["intrinsicCapabilities"]["cards"][number]["profile"]["abilities"][number];

const interactionFamilies = {
  "single-removal": "spot-removal",
  "board-wipe": "board-wipe",
  counterspell: "counterspell",
  protection: "protection",
  "stax-lock": "stax",
  "graveyard-hate": "stax",
} as const;

function familyFor(role: Role) {
  if (role.role === "mana-acceleration") return "ramp";
  if (role.role !== "interaction") return role.role;
  if (role.subRole && Object.hasOwn(interactionFamilies, role.subRole)) {
    return interactionFamilies[role.subRole as keyof typeof interactionFamilies];
  }
  return "other-interaction";
}

/** Return null when the declaration does not establish a complete fixed mana payment. */
function fixedActivationMana(ability: Ability) {
  if (ability.kind !== "activated" || !("costs" in ability)) return null;
  let total = 0;
  for (const cost of ability.costs) {
    if (cost.kind === "mana") {
      if (!("generic" in cost) || !("pips" in cost) || !cost.pips) return null;
      total += cost.generic + Object.values(cost.pips).reduce((sum, count) => sum + count, 0);
    } else if (
      ![
        "tap-source",
        "sacrifice-source",
        "discard",
        "exile",
        "sacrifice",
        "pay-life",
        "remove-counters",
        "loyalty",
      ].includes(cost.kind)
    ) {
      return null;
    }
  }
  return total;
}

/** Resolve legacy role pointers against the exact Oracle, ability, instruction and source face.
 * Deck-specific quantities and pools remain on the selected handoff, never on the intrinsic profile.
 */
export function projectRoleEvidence(basic: RoleInputs) {
  const facts = new Map(basic.cardFacts.map((fact) => [fact.oracleId, fact]));
  const intrinsic = new Map(basic.intrinsicCapabilities.cards.map((card) => [card.oracleId, card]));
  return basic.capabilityFeatures.roles.map((role) => {
    const fact = facts.get(role.oracleId);
    const card = intrinsic.get(role.oracleId);
    const match = /^\/abilities\/(\d+)\/instructions\/(\d+)$/.exec(role.locator);
    if (!fact || !card || !match || fact.zone !== role.zone || fact.quantity !== role.quantity) {
      throw new Error(`Role evidence has no matching card or instruction: ${role.roleId}`);
    }
    const ability = card.profile.abilities[Number(match[1])];
    const definition = card.abilities.find((entry) => entry.pointer === `/abilities/${match[1]}`);
    if (
      !ability ||
      !("instructions" in ability) ||
      !definition ||
      definition.definitionId !== role.definitionId ||
      definition.key !== ability.abilityKey ||
      ability.origin.faceIndex !== role.faceIndex
    ) {
      throw new Error(`Role ability binding mismatch: ${role.roleId}`);
    }
    const instruction = ability.instructions[Number(match[2])];
    if (
      !instruction ||
      ("operation" in instruction ? instruction.operation : instruction.kind) !== role.operation
    ) {
      throw new Error(`Role instruction mismatch: ${role.roleId}`);
    }
    const face = fact.faces.find((entry) => entry.faceIndex === role.faceIndex);
    const evidenceIds = ability.origin.lineIndexes.map((index) => {
      const line = face?.abilityLines.find((entry) => entry.lineIndex === index);
      if (!line) throw new Error(`Role evidence line missing: ${role.roleId} at line ${index}`);
      return line.evidence.evidenceId;
    });
    const quantityKeys = "quantityKeys" in instruction ? instruction.quantityKeys : [];
    const quantities =
      "quantities" in ability
        ? ability.quantities.filter((q) => quantityKeys.includes(q.quantityKey))
        : [];
    const amount =
      quantities.length === 1 && quantities[0].kind === "constant" ? quantities[0].value : null;
    return {
      roleId: role.roleId,
      oracleId: role.oracleId,
      faceIndex: role.faceIndex,
      definitionId: role.definitionId,
      locator: role.locator,
      family: familyFor(role),
      status: role.status,
      subject: role.subject,
      operation: role.operation,
      pattern: role.pattern,
      repeatable: role.repeatable,
      evidenceIds,
      activationMana: fixedActivationMana(ability),
      amount,
      roleUseFactors: {
        abilityKind: ability.kind,
        scope: ability.functionScope,
        timing: "activationTiming" in ability ? ability.activationTiming : null,
        limit: "limit" in ability ? ability.limit : null,
        duration: "duration" in instruction ? instruction.duration : null,
        selectorRefs:
          "queries" in ability && "queryKeys" in instruction
            ? ability.queries.flatMap((q, i) =>
                instruction.queryKeys.includes(q.queryKey)
                  ? [definition.pointer + "/queries/" + i]
                  : [],
              )
            : [],
        costRefs:
          "costs" in ability ? ability.costs.map((_, i) => definition.pointer + "/costs/" + i) : [],
        conditionRefs:
          "conditions" in ability
            ? ability.conditions.map((_, i) => definition.pointer + "/conditions/" + i)
            : [],
        eventRefs:
          "events" in ability
            ? ability.events.map((_, i) => definition.pointer + "/events/" + i)
            : "trigger" in ability
              ? [definition.pointer + "/trigger"]
              : [],
        quantityRefs:
          "quantities" in ability
            ? ability.quantities.flatMap((q, i) =>
                quantityKeys.includes(q.quantityKey)
                  ? [definition.pointer + "/quantities/" + i]
                  : [],
              )
            : [],
      },
      handDrawMode: role.operation === "draw" ? projectHandDrawMode(ability) : null,
    };
  });
}

const natural = z.number().int().nonnegative();
const handDraw = z.object({
  kind: z.literal("activated"),
  functionScope: z.object({ kind: z.literal("zones"), zones: z.tuple([z.literal("hand")]) }),
  activationTiming: z.literal("priority"),
  conditions: z.array(z.unknown()).length(0),
  instructions: z.tuple([
    z.object({
      operation: z.literal("draw"),
      quantityKeys: z.tuple([z.string()]),
      queryKeys: z.tuple([z.string()]),
    }),
  ]),
  queries: z.array(
    z.object({
      queryKey: z.string(),
      kind: z.string(),
      players: z.string().optional(),
      selection: z.string().optional(),
    }),
  ),
  quantities: z.array(
    z.object({ quantityKey: z.string(), kind: z.literal("constant"), value: natural }),
  ),
  costs: z.array(
    z.discriminatedUnion("kind", [
      z.strictObject({
        kind: z.literal("mana"),
        generic: natural,
        pips: z.strictObject({
          W: natural,
          U: natural,
          B: natural,
          R: natural,
          G: natural,
          C: natural,
        }),
      }),
      z.strictObject({ kind: z.literal("discard"), queryKey: z.string(), count: z.literal(1) }),
      z.strictObject({ kind: z.literal("pay-life"), amount: z.string() }),
    ]),
  ),
});

/** Costs and output of a supported single-instruction draw from hand.
 * earliestManaTurn describes only the mana requirement, independent of having the card or enough life.
 */
export function projectHandDrawMode(input: unknown) {
  const parsed = handDraw.safeParse(input);
  if (!parsed.success) return null;
  const {
    instructions: [instruction],
    quantities,
    queries,
    costs,
  } = parsed.data;
  if (
    !queries.some(
      (q) => q.queryKey === instruction.queryKeys[0] && q.kind === "players" && q.players === "you",
    )
  )
    return null;
  const amount = (key: string) => quantities.find((q) => q.quantityKey === key)?.value;
  const cardsToHand = amount(instruction.quantityKeys[0]);
  if (cardsToHand === undefined) return null;
  let activationMana = 0;
  let cardsSpent = 0;
  let lifePaid = 0;
  for (const cost of costs) {
    if (cost.kind === "mana")
      activationMana += cost.generic + Object.values(cost.pips).reduce((sum, n) => sum + n, 0);
    if (cost.kind === "pay-life") {
      const life = amount(cost.amount);
      if (life === undefined) return null;
      lifePaid += life;
    }
    if (cost.kind === "discard") {
      if (
        !queries.some(
          (q) => q.queryKey === cost.queryKey && q.kind === "objects" && q.selection === "source",
        )
      )
        return null;
      cardsSpent += cost.count;
    }
  }
  if (cardsSpent !== 1) return null;
  return {
    activationMana,
    lifePaid,
    cardsToHand,
    cardsSpent,
    netCards: cardsToHand - cardsSpent,
    earliestManaTurn: Math.max(1, activationMana),
  };
}

type EffectQuery = {
  kind: string;
  location?: { kind: string; zone?: string };
  selection?: string;
  perspective?: string;
  qualifier?: string | null;
};

export const ROLE_FACT_PROJECTION_POLICY = Object.freeze({
  version: "RoleFactProjectionPolicy@1",
  stackSubjects: "target-or-qualified-up-to-target-not-source",
  stackDisplacement: "target-to-hand-or-top-bottom-library",
  stackCoverage: "unrestricted-spell-branch-and-descriptive-qualifier-versus-filtered-targets",
  redirection: "change-target-or-choose-new-targets-for-target-spell-or-ability-not-copy",
  activationLock: "battlefield-non-source-object-activation-restriction-all-controllers-preserved",
  exileAccess: "cast-or-play-permission-bound-to-exile-query",
});

/** Classify only the objects referenced by this instruction. Other clauses often mention unrelated zones. */
export function classifyBoundEffect(
  operation: string,
  queries: readonly EffectQuery[],
  statement: string,
) {
  const text = statement.replace(/\s*\((?:q|v)\d+\)/g, "");
  const objects = queries.filter((q) => q.kind === "objects" && q.location?.kind === "zone");
  const inZone = (zone: string) => objects.some((q) => q.location?.zone === zone);
  const stackTarget = objects.some(
    (q) =>
      q.location?.zone === "stack" &&
      (q.selection === "target" ||
        (q.selection === "up-to" && /\btarget\b/i.test(q.qualifier ?? ""))),
  );
  switch (operation) {
    case "move-zone":
      if (
        inZone("graveyard") &&
        /\b(?:from|in) (?:a|your|any|an opponent.s) graveyard\b[^.]*\b(?:onto|to) the battlefield\b/i.test(
          text,
        )
      )
        return "reanimation";
      if (
        stackTarget &&
        (/\b(?:top|bottom)\b[^.]*\blibrary\b|\blibrary\b[^.]*\b(?:top|bottom)\b/i.test(text) ||
          /\breturn\b[^.]*\bhand\b/i.test(text))
      )
        return "stack-displacement";
      break;
    case "cast-permission":
    case "play-permission":
      if (/\bas though (?:it|they) had flash\b/i.test(text)) return "timing-permission";
      if (inZone("exile") && /\b(?:cast|play)\b[^.]*\bexil(?:e|ed)\b/i.test(text))
        return "exile-access";
      break;
    case "change-target":
    case "choice":
      if (
        stackTarget &&
        /\bchange (?:a|the) targets?\b|\bchoose new targets? for target (?:spell|ability)\b/i.test(
          text,
        )
      )
        return "stack-redirection";
      break;
    case "continuous-rule-modification":
    case "activation-restriction":
      if (queries.some((q) => q.kind === "players") && /\byou gain protection from\b/i.test(text))
        return "player-protection";
      if (
        objects.some((q) => q.location?.zone === "battlefield" && q.selection !== "source") &&
        /\bactivated abilities\b[^.]*\b(?:can't|cannot) be activated\b/i.test(text)
      )
        return "activation-lock";
      break;
    case "block-restriction":
      if (/\b(?:creatures? you control|this creature) (?:can't|cannot) be blocked\b/i.test(text))
        return "evasion";
      break;
    case "look-select":
      if (
        (inZone("exile") ||
          queries.some(
            (query) =>
              query.kind === "objects" &&
              query.location?.kind === "zone" &&
              query.location?.zone === "library" &&
              query.perspective === "you",
          )) &&
        /\blook at\b/i.test(text)
      )
        return "selection";
      break;
  }
  return null;
}

/** Scan the audited profile independently of old taxonomy recall; keep its definition and instruction identity. */
export function projectAdditionalRoleFacts(
  basic: Pick<RoleInputs, "cardFacts" | "intrinsicCapabilities">,
) {
  const result = [];
  const profiles = new Map(basic.intrinsicCapabilities.cards.map((card) => [card.oracleId, card]));
  for (const fact of basic.cardFacts) {
    const card = profiles.get(fact.oracleId);
    if (!card) throw new Error(`Missing intrinsic profile: ${fact.oracleId}`);
    for (const [ai, ability] of card.profile.abilities.entries()) {
      if (!("instructions" in ability) || !("queries" in ability)) continue;
      const face = fact.faces.find((f) => f.faceIndex === ability.origin.faceIndex);
      for (const [ii, instruction] of ability.instructions.entries()) {
        if (!("operation" in instruction) || !("queryKeys" in instruction)) continue;
        const queries = ability.queries.filter((q) => instruction.queryKeys.includes(q.queryKey));
        const effect = classifyBoundEffect(instruction.operation, queries, instruction.statement);
        if (!effect) continue;
        const pointer = `/abilities/${ai}`;
        const definition = card.abilities.find(
          (d) => d.pointer === pointer && d.key === ability.abilityKey,
        );
        if (!definition || !face || !ability.origin.lineIndexes.length)
          throw new Error(`Unbound role fact: ${fact.oracleId} ${pointer}`);
        const evidenceIds = ability.origin.lineIndexes.map((index) => {
          const line = face.abilityLines.find((l) => l.lineIndex === index);
          if (!line)
            throw new Error(`Missing role source line: ${fact.oracleId} ${pointer} ${index}`);
          return line.evidence.evidenceId;
        });
        const repeatable =
          ability.kind === "activated" &&
          "costs" in ability &&
          ability.costs.every((c) => ["tap-source", "mana", "pay-life"].includes(c.kind));
        const quantities =
          "quantities" in ability && "quantityKeys" in instruction
            ? ability.quantities.filter((quantity) =>
                instruction.quantityKeys.includes(quantity.quantityKey),
              )
            : [];
        const amount =
          quantities.length === 1 && quantities[0].kind === "constant" ? quantities[0].value : null;
        result.push({
          oracleId: fact.oracleId,
          zone: fact.zone,
          faceIndex: face.faceIndex,
          effect,
          repeatable,
          operation: String(instruction.operation),
          amount,
          definitionId: definition.definitionId,
          locator: `${pointer}/instructions/${ii}`,
          evidenceIds,
        });
      }
    }
  }
  return result;
}

/** Breadth measures reachable copies. Exact membership remains available for individual route slots. */
export function projectTutorCoverage(
  pools: BasicAnalysisHandoffV7["staticSearchPools"],
  quantities: ReadonlyMap<string, number>,
) {
  const exactTargets = new Set<string>();
  let complete = pools.length > 0;
  for (const pool of pools) {
    if (pool.oracleId !== pools[0].oracleId || pool.zone !== pools[0].zone)
      throw new Error("Mixed tutor sources");
    if (pool.status !== "exact") {
      complete = false;
      continue;
    }
    if (!pool.candidateOracleIds || pool.count === null)
      throw new Error("Missing exact tutor targets");
    const unique = new Set(pool.candidateOracleIds);
    if (unique.size !== pool.candidateOracleIds.length)
      throw new Error("Duplicated exact tutor target");
    let count = 0;
    for (const id of unique) {
      const quantity = quantities.get(id);
      if (quantity === undefined || !Number.isSafeInteger(quantity) || quantity <= 0)
        throw new Error(`Invalid tutor target: ${id}`);
      exactTargets.add(id);
      count += quantity;
    }
    if (pool.count !== count) throw new Error(`Tutor target count mismatch: ${pool.oracleId}`);
  }
  const candidateOracleIds = [...exactTargets].sort();
  const copies = complete ? candidateOracleIds.reduce((n, id) => n + quantities.get(id)!, 0) : null;
  return {
    complete,
    candidateOracleIds,
    copies,
    breadth: copies === null ? null : Math.min(1, Math.log1p(copies) / Math.log(56)),
  };
}

export function projectDeckTutorCoverage(basic: RoleInputs) {
  const quantities = new Map(
    basic.cardFacts.filter((f) => f.zone === "main").map((f) => [f.oracleId, f.quantity]),
  );
  const sources = new Map<string, BoundSearchPoolInput[]>();
  for (const pool of basic.staticSearchPools) {
    const binding = pool.searchBinding;
    // Historical pools have no instruction identity and cannot quantify a particular ability's breadth.
    if (!binding) continue;
    const profile = basic.intrinsicCapabilities.cards.find(
      (card) => card.oracleId === pool.oracleId,
    );
    const [ai, ii] = [Number(binding.locator.split("/")[2]), Number(binding.locator.split("/")[4])];
    const ability = profile?.profile.abilities[ai];
    const definition = profile?.abilities.find(
      (row) => row.definitionId === binding.definitionId && row.pointer === "/abilities/" + ai,
    );
    const instruction = ability && "instructions" in ability ? ability.instructions[ii] : null;
    const fact = basic.cardFacts.find(
      (fact) => fact.oracleId === pool.oracleId && fact.zone === pool.zone,
    );
    const face = fact?.faces.find((face) => face.faceIndex === binding.faceIndex);
    const evidence = ability?.origin.lineIndexes.map(
      (index) => face?.abilityLines.find((line) => line.lineIndex === index)?.evidence.evidenceId,
    );
    if (
      !definition ||
      !ability ||
      !instruction ||
      !face ||
      ability.origin.faceIndex !== binding.faceIndex ||
      ("operation" in instruction ? instruction.operation : instruction.kind) !== "search" ||
      !evidence?.length ||
      evidence.some((id, index) => !id || id !== binding.evidenceIds[index]) ||
      evidence.length !== binding.evidenceIds.length
    )
      throw new Error("Unbound tutor search pool");
    if (binding.queryPointer === binding.locator + "/objects") {
      if (!("objects" in instruction) || !instruction.objects)
        throw new Error("Unbound inline search selector");
    } else {
      const qi = Number(binding.queryPointer.split("/")[4]);
      const query = "queries" in ability ? ability.queries[qi] : null;
      if (
        !binding.queryPointer.startsWith("/abilities/" + ai + "/queries/") ||
        !query ||
        !("queryKeys" in instruction) ||
        !instruction.queryKeys.includes(query.queryKey) ||
        query.kind !== "objects" ||
        query.qualifier !== pool.qualifier
      )
        throw new Error("Unbound tutor search query");
    }
    const key = JSON.stringify([pool.zone, pool.oracleId, binding.definitionId, binding.locator]);
    const existing = sources.get(key);
    if (existing) existing.push(pool);
    else sources.set(key, [pool]);
  }
  return [...sources.values()].map((pools) => ({
    oracleId: pools[0].oracleId,
    zone: pools[0].zone,
    definitionId: pools[0].searchBinding!.definitionId,
    locator: pools[0].searchBinding!.locator,
    ...projectTutorCoverage(pools, quantities),
  }));
}

export function projectManaOutput(mode: {
  deploymentMana: number;
  activationMana: number;
  grossMana: number;
  consumesSource: boolean;
  tapRequired: boolean;
  creature: boolean;
  haste: boolean;
  entersTapped: boolean;
  untapsNormally: boolean;
}) {
  const netPerUse = mode.grossMana - mode.activationMana;
  const immediatelyUsable =
    !mode.tapRequired || (!mode.entersTapped && (!mode.creature || mode.haste));
  const netOnDeployment = (immediatelyUsable ? netPerUse : 0) - mode.deploymentMana;
  let nextTurnMainPhase: number | null = netPerUse;
  if (immediatelyUsable && mode.consumesSource) nextTurnMainPhase = 0;
  else if (mode.tapRequired && !mode.untapsNormally) nextTurnMainPhase = null;
  // Offset zero is the deployment turn. Count at most one activation per main phase.
  let paybackTurns: number | "conditional" | "unreachable" = "unreachable";
  if (netOnDeployment >= 0) paybackTurns = 0;
  else if (
    netPerUse > 0 &&
    !(mode.consumesSource && (immediatelyUsable || netPerUse < mode.deploymentMana))
  ) {
    if (nextTurnMainPhase === null) paybackTurns = "conditional";
    else if (nextTurnMainPhase > 0) paybackTurns = Math.ceil(-netOnDeployment / nextTurnMainPhase);
  }
  return { netOnDeployment, nextTurnMainPhase, netPerUse, paybackTurns };
}

/** Fixed-output printed modes only. Variable output, conditional mana and other setup stay unquantified. */
export function projectFixedManaModes(basic: RoleInputs) {
  const records = [];
  const facts = new Map(basic.cardFacts.map((f) => [f.oracleId, f]));
  for (const card of basic.intrinsicCapabilities.cards) {
    const fact = facts.get(card.oracleId);
    if (!fact || fact.faces.length !== 1 || fact.faces[0].cardTypes.includes("Land")) continue;
    const face = fact.faces[0];
    const text = face.oracleText ?? "";
    // Entry replacements with a resource payment need an explicit deployment state.
    if (
      /\b(?:as|if)\b[^.\n]*\benter\w*\b[^.\n]*\b(?:discard|sacrifice|pay|exile)\b|\bunless you (?:pay|discard|sacrifice|exile)\b/i.test(
        text,
      )
    )
      continue;
    for (const [ai, ability] of card.profile.abilities.entries()) {
      if (
        (ability.kind !== "spell" && ability.kind !== "activated") ||
        !("instructions" in ability) ||
        ("conditions" in ability && ability.conditions.length > 0) ||
        ability.instructions.length !== 1
      )
        continue;
      const inst = ability.instructions[0];
      if (!("production" in inst)) continue;
      const production = inst.production;
      const colors = ["W", "U", "B", "R", "G"] as const;
      let grossMana: number;
      let producedColors: string[];
      if (production.kind === "fixed" && "mana" in production) {
        grossMana = Object.values(production.mana).reduce((sum, n) => sum + n, 0);
        producedColors = [...colors, "C"].filter(
          (color) => production.mana[color as keyof typeof production.mana] > 0,
        );
      } else if (
        (production.kind === "choose-color" || production.kind === "commander-colors") &&
        "amount" in production
      ) {
        const quantity =
          "quantities" in ability
            ? ability.quantities.find((quantity) => quantity.quantityKey === production.amount)
            : null;
        if (
          quantity?.kind !== "constant" ||
          !Number.isSafeInteger(quantity.value) ||
          quantity.value < 0
        )
          continue;
        producedColors =
          production.kind === "choose-color"
            ? [...colors]
            : colors.filter((color) =>
                basic.cardFacts.some(
                  (fact) => fact.zone === "command" && fact.colorIdentity.includes(color),
                ),
              );
        grossMana = producedColors.length ? quantity.value : 0;
      } else continue;
      const costs = ability.kind === "activated" && "costs" in ability ? ability.costs : [];
      if (
        costs.some(
          (cost) => !["mana", "tap-source", "sacrifice", "sacrifice-source"].includes(cost.kind),
        )
      )
        continue;
      if (
        costs.some(
          (cost) =>
            cost.kind === "sacrifice" &&
            !(
              "queries" in ability &&
              ability.queries.some(
                (q) =>
                  q.queryKey === cost.queryKey && q.kind === "objects" && q.selection === "source",
              )
            ),
        )
      )
        continue;
      const activationMana = ability.kind === "spell" ? 0 : fixedActivationMana(ability);
      if (activationMana === null) continue;
      const consumesSource =
        ability.kind === "spell" ||
        costs.some((c) => c.kind === "sacrifice" || c.kind === "sacrifice-source");
      const tapRequired = costs.some((c) => c.kind === "tap-source");
      if (/\benters (?:the battlefield )?tapped (?:unless|if)\b/i.test(text)) continue;
      const mode = {
        deploymentMana: fact.manaValue,
        activationMana,
        grossMana,
        consumesSource,
        tapRequired,
        creature: face.cardTypes.includes("Creature"),
        haste: fact.keywords.includes("Haste"),
        entersTapped: /\benters (?:the battlefield )?tapped\b/i.test(text),
        untapsNormally: !/\b(?:doesn't|does not) untap during your untap step\b/i.test(text),
      };
      const definition = card.abilities.find(
        (d) => d.pointer === `/abilities/${ai}` && d.key === ability.abilityKey,
      );
      if (!definition) throw new Error(`Missing mana mode definition: ${card.oracleId} ${ai}`);
      const evidenceIds = ability.origin.lineIndexes.map((index) => {
        const line = face.abilityLines.find((line) => line.lineIndex === index);
        if (!line) throw new Error("Missing mana output evidence");
        return line.evidence.evidenceId;
      });
      records.push({
        oracleId: card.oracleId,
        definitionId: definition.definitionId,
        locator: "/abilities/" + ai + "/instructions/0",
        faceIndex: face.faceIndex,
        evidenceIds,
        productionKind: production.kind,
        producedColors,
        mode,
        ...projectManaOutput(mode),
      });
    }
  }
  return records;
}

/** One activation per supplied opportunity. Timing, untaps and access are resolved downstream. */
export function evaluateDrawScaling(
  model: { countersAddedBeforeDraw: number },
  initialCounters: number,
  activations: number,
) {
  if (
    ![initialCounters, activations, model.countersAddedBeforeDraw].every(
      (n) => Number.isSafeInteger(n) && n >= 0,
    ) ||
    activations > 1000
  )
    throw new Error("Invalid draw scaling scenario");
  return Array.from(
    { length: activations },
    (_, i) => initialCounters + (i + 1) * model.countersAddedBeforeDraw,
  );
}

function projectDrawScaling(basic: RoleInputs) {
  const models = [];
  for (const card of basic.intrinsicCapabilities.cards) {
    for (const [ai, ability] of card.profile.abilities.entries()) {
      if (ability.kind !== "activated" || !("quantities" in ability)) continue;
      for (const [ii, instruction] of ability.instructions.entries()) {
        if (instruction.operation !== "draw") continue;
        const quantities = ability.quantities.filter((q) =>
          instruction.quantityKeys.includes(q.quantityKey),
        );
        if (quantities.length !== 1 || quantities[0].kind !== "counter-count") continue;
        const count = quantities[0];
        const query = ability.queries.find((q) => q.queryKey === count.queryKey);
        if (!query || query.kind !== "objects" || query.selection !== "source") continue;
        const additions = ability.instructions
          .slice(0, ii)
          .filter(
            (i) =>
              i.operation === "put-counter" &&
              i.queryKeys.includes(count.queryKey) &&
              i.statement.toLowerCase().includes(count.counter.toLowerCase()),
          );
        if (additions.length !== 1) continue;
        const amounts = ability.quantities.filter((q) =>
          additions[0].quantityKeys.includes(q.quantityKey),
        );
        if (amounts.length !== 1 || amounts[0].kind !== "constant") continue;
        const definition = card.abilities.find((a) => a.pointer === "/abilities/" + ai)!;
        models.push({
          oracleId: card.oracleId,
          definitionId: definition.definitionId,
          locator: "/abilities/" + ai + "/instructions/" + ii,
          counter: count.counter,
          countersAddedBeforeDraw: amounts[0].value,
          activationMana: fixedActivationMana(ability),
          costRefs: ability.costs.map((_, i) => "/abilities/" + ai + "/costs/" + i),
          quantityRef: "/abilities/" + ai + "/quantities/" + ability.quantities.indexOf(count),
          upkeepObligations: card.profile.abilities.flatMap((other, oi) =>
            "instructions" in other &&
            "quantities" in other &&
            other.quantities.some((q) => q.kind === "counter-count" && q.counter === count.counter)
              ? other.instructions.flatMap((i, ci) =>
                  i.operation === "lose-life"
                    ? [
                        {
                          locator: "/abilities/" + oi + "/instructions/" + ci,
                          statement: i.statement,
                        },
                      ]
                    : [],
                )
              : [],
          ),
        });
      }
    }
  }
  return models;
}

function projectCostReductionCoverage(basic: RoleInputs) {
  return (basic.capabilityFeatures.costReductions ?? []).map((reduction) => {
    const source = basic.intrinsicCapabilities.cards.find((c) => c.oracleId === reduction.oracleId);
    const fact = basic.cardFacts.find((f) => f.oracleId === reduction.oracleId);
    if (!source || !fact) throw new Error("Unbound reduction source: " + reduction.oracleId);
    const definitionIds: string[] = [],
      evidenceIds: string[] = [];
    for (const [ai, ability] of source.profile.abilities.entries()) {
      if (
        !("instructions" in ability) ||
        !ability.instructions.some((i) => "operation" in i && i.operation === "cost-reduction")
      )
        continue;
      const binding = source.abilities.find((a) => a.pointer === "/abilities/" + ai);
      const face = fact.faces.find((f) => f.faceIndex === ability.origin.faceIndex);
      if (!binding || !face) throw new Error("Missing reduction ability binding");
      definitionIds.push(binding.definitionId);
      for (const index of ability.origin.lineIndexes) {
        const line = face.abilityLines.find((l) => l.lineIndex === index);
        if (!line) throw new Error("Missing reduction evidence line");
        evidenceIds.push(line.evidence.evidenceId);
      }
    }
    const denominator = basic.cardFacts.filter(
      (f) => ["main", "command"].includes(f.zone) && !f.faces[0].cardTypes.includes("Land"),
    );
    const eligible = new Set(reduction.matchingOracleIds);
    const targets = denominator.flatMap((f) => {
      // Split and transform faces require per-mode cast decisions.
      if (
        f.oracleId === reduction.oracleId ||
        !eligible.has(f.oracleId) ||
        f.faces.length !== 1 ||
        f.faces[0].hasVariableMana
      )
        return [];
      const genericSaved = Math.min(
        reduction.genericAmount,
        parseManaCostV2(f.faces[0].manaCost).effectiveGeneric,
      );
      return genericSaved > 0 ? [{ oracleId: f.oracleId, copies: f.quantity, genericSaved }] : [];
    });
    const eligibleCopies = targets.reduce((sum, target) => sum + target.copies, 0);
    const nonlandCopies = denominator.reduce((sum, f) => sum + f.quantity, 0);
    return {
      oracleId: reduction.oracleId,
      definitionIds,
      evidenceIds,
      genericAmount: reduction.genericAmount,
      targets,
      eligibleCopies,
      nonlandCopies,
      coverage: nonlandCopies ? eligibleCopies / nonlandCopies : 0,
      excludedVariableOrMultiface: denominator
        .filter(
          (f) => eligible.has(f.oracleId) && (f.faces.length !== 1 || f.faces[0].hasVariableMana),
        )
        .map((f) => f.oracleId),
    };
  });
}

/** Printed hand and selection accounting under a declared cast-from-hand setup.
 * A persistent engine's setup and later resolutions remain separate quantities. */
export function projectDrawAccessModes(
  basic: RoleInputs,
  rows: Array<
    | ReturnType<typeof projectRoleEvidence>[number]
    | ReturnType<typeof projectAdditionalRoleFacts>[number]
  > = [...projectRoleEvidence(basic), ...projectAdditionalRoleFacts(basic)],
) {
  const seen = new Set<string>();
  return rows
    .filter((row) => {
      if (!["draw", "scry", "surveil", "look-select", "reveal-select"].includes(row.operation))
        return false;
      const key = row.oracleId + row.definitionId + row.locator;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map((row) => {
      const card = basic.intrinsicCapabilities.cards.find(
        (card) => card.oracleId === row.oracleId,
      )!;
      const fact = basic.cardFacts.find((fact) => fact.oracleId === row.oracleId)!;
      const ability = card.profile.abilities[Number(row.locator.split("/")[2])];
      const face = fact.faces.find((face) => face.faceIndex === row.faceIndex)!;
      const instruction =
        "instructions" in ability ? ability.instructions[Number(row.locator.split("/")[4])] : null;
      const statement = instruction && "statement" in instruction ? instruction.statement : null;
      const selfEntryDraw =
        ability.kind === "triggered" &&
        "events" in ability &&
        "queries" in ability &&
        ability.events.some(
          (event) =>
            event.kind === "zone-change" &&
            /\benters?\b/i.test(event.statement) &&
            ability.queries.some(
              (query) =>
                event.queryKeys.includes(query.queryKey) &&
                query.kind === "objects" &&
                query.objects.anyOf.length > 0 &&
                query.objects.anyOf.every((branch) =>
                  branch.allOf.some(
                    (predicate) =>
                      predicate.kind === "source-relation" && predicate.value === "source",
                  ),
                ),
            ),
        );
      const draw = row.operation === "draw";
      const cycling = "handDrawMode" in row ? row.handDrawMode : projectHandDrawMode(ability);
      const accounting = projectDrawHandAccounting(
        fact,
        card,
        Number(row.locator.split("/")[2]),
        Number(row.locator.split("/")[4]),
      );
      const activationCardsFromHand = cycling
        ? cycling.cardsSpent
        : accounting.activationCardsFromHand;
      const leavesPermanent =
        !cycling &&
        face.cardTypes.some((type) =>
          ["Creature", "Artifact", "Enchantment", "Planeswalker", "Battle"].includes(type),
        );
      const deploymentCardsFromHand = cycling
        ? 0
        : ability.kind === "spell" || leavesPermanent
          ? 1
          : 0;
      const cardsIntoHand = draw ? (cycling?.cardsToHand ?? row.amount) : 0;
      const perResolutionHandNet =
        cardsIntoHand !== null &&
        activationCardsFromHand !== null &&
        accounting.additionalCostCardsFromHand !== null &&
        accounting.resolutionCardsFromHand !== null &&
        accounting.handAccountingStatus !== "requires-state"
          ? cardsIntoHand -
            activationCardsFromHand -
            accounting.additionalCostCardsFromHand -
            accounting.resolutionCardsFromHand
          : null;
      return {
        oracleId: row.oracleId,
        faceIndex: row.faceIndex,
        definitionId: row.definitionId,
        locator: row.locator,
        evidenceIds: row.evidenceIds,
        operation: row.operation,
        ...accounting,
        cardsIntoHand,
        activationCardsFromHand,
        deploymentCardsFromHand,
        firstResolutionHandNet:
          draw && perResolutionHandNet !== null
            ? perResolutionHandNet - deploymentCardsFromHand
            : null,
        perResolutionHandNet: draw ? perResolutionHandNet : null,
        leavesPermanent,
        selfEntryDraw,
        repeatable: row.repeatable,
        selectionDepth: draw ? accounting.postDrawSelectionDepth : row.amount,
        selectionStatement: draw ? null : statement,
        setupAssumption: "cast-from-hand-or-declared-hand-activation" as const,
      };
    });
}

export function projectTopLibraryRoleFacts(
  basic: Pick<RoleInputs, "cardFacts" | "intrinsicCapabilities">,
) {
  return projectTopLibraryAccessModes(basic).map((mode) => {
    const fact = basic.cardFacts.find((fact) => fact.oracleId === mode.oracleId)!;
    const card = basic.intrinsicCapabilities.cards.find((card) => card.oracleId === mode.oracleId)!;
    const ability = card.profile.abilities[Number(mode.locator.split("/")[2])];
    return {
      oracleId: mode.oracleId,
      zone: fact.zone,
      faceIndex: mode.faceIndex,
      effect: "top-library-access" as const,
      repeatable: mode.accessPattern === "continuous-top" || ability.kind === "triggered",
      operation: mode.permissions[0].permission === "cast" ? "cast-permission" : "play-permission",
      amount: mode.maximumUsesPerResolution,
      definitionId: mode.definitionId,
      locator: mode.locator,
      evidenceIds: mode.evidenceIds,
      modeId: mode.modeId,
      exclusiveGroup: mode.modeId,
      instructionLocators: mode.instructionLocators,
      topLibraryStatus: mode.status,
      topLibraryReasons: mode.reasonCodes,
    };
  });
}

export function buildRoleEvidence(
  basic: RoleInputs,
  options?: {
    topLibraryAccess: true;
    stackInteractions?: true;
    lifecycleRoles?: true;
    conditionalRoleReferences?: true;
    drawScalingReferences?: true;
    drawTriggerFactors?: true;
    tutorUseFacts?: true;
    drawPaymentScopes?: true;
    drawTriggerOpportunities?: true;
    drawChoiceReferences?: true;
    protectionAttachmentReferences?: true;
  },
) {
  if (options?.protectionAttachmentReferences && !options.drawChoiceReferences)
    throw Error("Equipment role references require the complete source producer");
  if (options?.drawChoiceReferences && !options.drawTriggerOpportunities)
    throw Error("Per-card draw references require the complete opportunity producer");
  if (options?.drawTriggerOpportunities && !options.drawPaymentScopes)
    throw Error("Trigger opportunities require the complete scoped source producer");
  if (options?.drawPaymentScopes && !options.tutorUseFacts)
    throw new Error("Scoped draw payments require the complete source-facts producer");
  if (options?.tutorUseFacts && !options.drawTriggerFactors)
    throw new Error("Tutor source facts require the complete explicit role producer");
  if (options?.drawTriggerFactors && !options.drawScalingReferences)
    throw new Error("Draw trigger factors require the explicit complete role producer");
  if (options?.drawScalingReferences && !options.conditionalRoleReferences)
    throw new Error("Draw scaling reference requires the explicit complete role producer");
  if (options?.conditionalRoleReferences && !options.lifecycleRoles)
    throw new Error("Conditional role references require the explicit lifecycle producer");
  if (options?.lifecycleRoles && !options.stackInteractions)
    throw new Error("Lifecycle roles require the explicit stack and library producer");
  const roles = projectRoleEvidence(basic);
  const additionalRoleFacts: BoundEffect[] = [
    ...projectAdditionalRoleFacts(basic),
    ...(options?.topLibraryAccess ? projectTopLibraryRoleFacts(basic) : []),
  ];
  const fixedManaModes = projectFixedManaModes(basic);
  const interactionModes = projectInteractionModes(
    basic,
    options?.conditionalRoleReferences
      ? { costReference: ROLE_EFFECTIVENESS_V4_POLICY.conditionalRemoval }
      : undefined,
  );
  const protectionModes = (
    options?.protectionAttachmentReferences ? projectProtectionModesV2 : projectProtectionModes
  )(basic);
  const lifecycleRoleModes = options?.lifecycleRoles
    ? projectLifecycleRoleModes(
        basic,
        options.conditionalRoleReferences ? { strictTargetReference: true } : undefined,
      )
    : undefined;
  const stackInteractionModes = options?.stackInteractions
    ? projectStackInteractionModes(basic)
    : undefined;
  const topLibraryAccessModes = options?.topLibraryAccess
    ? projectTopLibraryAccessModes(basic)
    : undefined;
  const drawScalingReferences = options?.drawScalingReferences
    ? compileDrawScalingReferences(basic, projectDrawScaling(basic))
    : undefined;
  const drawTriggerFactors = options?.drawTriggerFactors
    ? (options.drawChoiceReferences
        ? compileDrawTriggerFactorsV4
        : options.drawTriggerOpportunities
          ? compileDrawTriggerFactorsV3
          : options.drawPaymentScopes
            ? compileDrawTriggerFactorsV2
            : compileDrawTriggerFactors)(
        basic,
        projectDrawAccessModes(basic, [...roles, ...additionalRoleFacts]),
      )
    : undefined;
  const tutorUseFacts = options?.tutorUseFacts
    ? projectTutorUseFacts({
        cardFacts: basic.cardFacts,
        intrinsicCapabilities: basic.intrinsicCapabilities,
      })
    : undefined;
  const contributionProjection = projectContributions(
    basic,
    roles,
    additionalRoleFacts,
    fixedManaModes,
    interactionModes,
    protectionModes,
    stackInteractionModes,
    lifecycleRoleModes,
    drawScalingReferences,
    drawTriggerFactors,
    tutorUseFacts,
  );
  if (topLibraryAccessModes)
    contributionProjection.contributions = contributionProjection.contributions.filter(
      (row) =>
        row.channel !== "filtering" ||
        !topLibraryAccessModes.some(
          (mode) =>
            mode.status === "bound" &&
            mode.accessPattern === "one-shot-top" &&
            mode.oracleId === row.oracleId &&
            mode.definitionId === row.definitionId &&
            mode.lookLocators.includes(row.locator),
        ),
    );
  return {
    schemaVersion: options?.protectionAttachmentReferences
      ? ("RoleEvidence@12" as const)
      : options?.drawChoiceReferences
        ? ("RoleEvidence@11" as const)
        : options?.drawTriggerOpportunities
          ? ("RoleEvidence@10" as const)
          : options?.drawPaymentScopes
            ? ("RoleEvidence@9" as const)
            : options?.tutorUseFacts
              ? ("RoleEvidence@8" as const)
              : options?.drawTriggerFactors
                ? ("RoleEvidence@7" as const)
                : options?.drawScalingReferences
                  ? ("RoleEvidence@6" as const)
                  : options?.conditionalRoleReferences
                    ? ("RoleEvidence@5" as const)
                    : options?.lifecycleRoles
                      ? ("RoleEvidence@4" as const)
                      : options?.stackInteractions
                        ? ("RoleEvidence@3" as const)
                        : options?.topLibraryAccess
                          ? ("RoleEvidence@2" as const)
                          : ("RoleEvidence@1" as const),
    visibility: "internal" as const,
    policyVersion: options?.drawChoiceReferences
      ? ROLE_EFFECTIVENESS_V8_POLICY.version
      : options?.drawTriggerOpportunities
        ? ROLE_EFFECTIVENESS_V7_POLICY.version
        : options?.drawTriggerFactors
          ? ROLE_EFFECTIVENESS_V6_POLICY.version
          : options?.drawScalingReferences
            ? ROLE_EFFECTIVENESS_V5_POLICY.version
            : options?.conditionalRoleReferences
              ? ROLE_EFFECTIVENESS_V4_POLICY.version
              : options?.lifecycleRoles
                ? ROLE_EFFECTIVENESS_V3_POLICY.version
                : options?.stackInteractions
                  ? ROLE_EFFECTIVENESS_V2_POLICY.version
                  : ROLE_EFFECTIVENESS_POLICY.version,
    roles,
    additionalRoleFacts,
    fixedManaModes,
    tutorCoverage: projectDeckTutorCoverage(basic),
    drawAccessModes: projectDrawAccessModes(basic, [...roles, ...additionalRoleFacts]),
    resourceAccessModes: projectResourceAccessModes(basic),
    ...(topLibraryAccessModes ? { topLibraryAccessModes } : {}),
    ...(stackInteractionModes ? { stackInteractionModes } : {}),
    ...(lifecycleRoleModes ? { lifecycleRoleModes } : {}),
    drawScaling: projectDrawScaling(basic),
    ...(drawScalingReferences ? { drawScalingReferences } : {}),
    ...(drawTriggerFactors ? { drawTriggerFactors } : {}),
    ...(tutorUseFacts ? { tutorUseFacts } : {}),
    costReductionCoverage: projectCostReductionCoverage(basic),
    ...(options?.protectionAttachmentReferences
      ? { protectionAttachmentReferences: PROTECTION_ATTACHMENT_PROJECTION_POLICY.version }
      : {}),
    interactionModes,
    protectionModes,
    ...contributionProjection,
  };
}
type RoleRecord = ReturnType<typeof projectRoleEvidence>[number];
type BoundEffect =
  | ReturnType<typeof projectAdditionalRoleFacts>[number]
  | ReturnType<typeof projectTopLibraryRoleFacts>[number];

function projectContributions(
  basic: RoleInputs,
  roles: RoleRecord[],
  additions: BoundEffect[],
  manaModes: ReturnType<typeof projectFixedManaModes>,
  interactionModes: InteractionMode[],
  protectionModes: ProtectionMode[],
  stackModes?: StackInteractionMode[],
  lifecycleModes?: LifecycleRoleMode[],
  scalingReferences?: ReturnType<typeof compileDrawScalingReferences>,
  triggerFactors?:
    | ReturnType<typeof compileDrawTriggerFactors>
    | ReturnType<typeof compileDrawTriggerFactorsV2>
    | ReturnType<typeof compileDrawTriggerFactorsV3>
    | ReturnType<typeof compileDrawTriggerFactorsV4>,
  tutorFacts?: ReturnType<typeof projectTutorUseFacts>,
) {
  const facts = new Map(basic.cardFacts.map((f) => [f.oracleId, f]));
  const profiles = new Map(basic.intrinsicCapabilities.cards.map((card) => [card.oracleId, card]));
  const byInstruction = new Map(additions.map((a) => [a.definitionId + a.locator, a]));
  const byMana = new Map(manaModes.map((m) => [m.definitionId, m]));
  const q = ROLE_EFFECTIVENESS_POLICY.quality;
  const contributions: Array<{
    oracleId: string;
    definitionId: string;
    locator: string;
    evidenceIds: string[];
    channel: RoleChannel;
    factors: RoleUnitFactors;
    baseEffectiveness: number;
    modeId?: string;
    exclusiveGroup?: string;
    instructionLocators?: string[];
  }> = [];
  const conditionalContributions: Array<
    (typeof contributions)[number] & {
      exclusiveGroup: string;
      prerequisites: string[];
      costEvidenceIds: string[];
      paymentDefinitionId: string;
      paymentAbilityPointer: string;
    }
  > = [];
  const scaling = projectDrawScaling(basic);
  const drawAccess = projectDrawAccessModes(basic, [...roles, ...additions]);
  const unsupported: Array<{
    oracleId: string;
    definitionId: string;
    locator: string;
    reason: string;
  }> = [];
  const seen = new Set<string>();

  function assess(
    row:
      | RoleRecord
      | BoundEffect
      | InteractionMode
      | ProtectionMode
      | StackInteractionMode
      | LifecycleRoleMode,
    channel: RoleChannel,
    factors: RoleUnitFactors,
  ) {
    const key = JSON.stringify([
      row.oracleId,
      row.definitionId,
      row.locator,
      channel,
      "modeId" in row ? row.modeId : null,
    ]);
    if (seen.has(key)) return;
    seen.add(key);
    const contribution = {
      oracleId: row.oracleId,
      definitionId: row.definitionId,
      locator: row.locator,
      evidenceIds: row.evidenceIds,
      channel,
      factors,
      baseEffectiveness: evaluateRoleUnits(channel, factors),
      ...("modeId" in row
        ? {
            modeId: row.modeId,
            exclusiveGroup: row.exclusiveGroup,
            instructionLocators: row.instructionLocators,
          }
        : {}),
    };
    contributions.push(contribution);
    if ("paymentKind" in row && row.paymentKind !== "printed") return;
    const card = profiles.get(row.oracleId)!;
    const abilityIndex = Number(row.locator.split("/")[2]);
    if (card.profile.abilities[abilityIndex].kind !== "spell") return;
    const face = facts.get(row.oracleId)!.faces.find((f) => f.faceIndex === row.faceIndex)!;
    // Free alternative payment is a conditional mode, never an unconditional deployment cost.
    for (const alternative of card.profile.abilities) {
      if (alternative.origin.faceIndex !== row.faceIndex || !("instructions" in alternative))
        continue;
      if (
        !alternative.instructions.some(
          (i) => "operation" in i && i.operation === "alternative-cost",
        ) ||
        !("conditions" in alternative) ||
        alternative.conditions.length === 0
      )
        continue;
      const sourceLines = face.abilityLines.filter((l) =>
        alternative.origin.lineIndexes.includes(l.lineIndex),
      );
      if (!sourceLines.some((l) => /without paying|rather than pay/i.test(l.text))) continue;
      const text = sourceLines.map((l) => l.text).join(" ");
      if (
        !/without paying (?:its|this spell.s) mana cost|pay.*life.*exile.*rather than pay/i.test(
          text,
        )
      )
        continue;
      const altFactors = { ...factors, mana: 0 };
      const paymentAbilityPointer =
        "/abilities/" +
        card.profile.abilities.findIndex(
          (ability) => ability.abilityKey === alternative.abilityKey,
        );
      const paymentBinding = card.abilities.find(
        (binding) =>
          binding.pointer === paymentAbilityPointer && binding.key === alternative.abilityKey,
      );
      if (!paymentBinding) throw new Error("Missing alternative payment ability binding");
      conditionalContributions.push({
        ...contribution,
        factors: altFactors,
        baseEffectiveness: evaluateRoleUnits(channel, altFactors),
        exclusiveGroup:
          "exclusiveGroup" in row ? row.exclusiveGroup : row.oracleId + ":" + row.locator,
        prerequisites: alternative.conditions.map((c) => c.statement),
        costEvidenceIds: sourceLines.map((l) => l.evidence.evidenceId),
        paymentDefinitionId: paymentBinding.definitionId,
        paymentAbilityPointer,
      });
    }
  }
  const lifecycleOwns = (row: { oracleId: string; definitionId: string; locator: string }) =>
    lifecycleModes?.some(
      (mode) =>
        mode.oracleId === row.oracleId &&
        mode.definitionId === row.definitionId &&
        mode.instructionLocators.includes(row.locator),
    );
  for (const row of [...roles, ...additions]) {
    if (lifecycleOwns(row)) continue;
    if (
      stackModes?.some(
        (mode) =>
          mode.oracleId === row.oracleId &&
          mode.definitionId === row.definitionId &&
          mode.instructionLocators.includes(row.locator),
      )
    )
      continue;
    if (
      protectionModes.some(
        (mode) =>
          mode.oracleId === row.oracleId &&
          mode.definitionId === row.definitionId &&
          mode.instructionLocators.includes(row.locator),
      )
    )
      continue;
    const card = facts.get(row.oracleId)!;
    const face = card.faces.find((f) => f.faceIndex === row.faceIndex)!;
    const profile = profiles.get(row.oracleId)!;
    const [ai, ii] = row.locator
      .split("/")
      .filter((_, i) => i === 2 || i === 4)
      .map(Number);
    const ability = profile.profile.abilities[ai];
    if (!("instructions" in ability))
      throw new Error("Missing contribution ability: " + row.definitionId);
    const instruction = ability.instructions[ii];
    const statement = "statement" in instruction ? instruction.statement : "";
    const lines = face.abilityLines
      .filter((l) => row.evidenceIds.includes(l.evidence.evidenceId))
      .map((l) => l.text)
      .join("\n");
    const op = "operation" in instruction ? instruction.operation : instruction.kind;
    const effect =
      "effect" in row ? row.effect : byInstruction.get(row.definitionId + row.locator)?.effect;
    const unknown = (reason: string) =>
      unsupported.push({
        oracleId: row.oracleId,
        definitionId: row.definitionId,
        locator: row.locator,
        reason,
      });
    if ("status" in row && row.status !== "confirmed" && !effect) {
      unknown("unresolved-role");
      continue;
    }
    const cycling = "handDrawMode" in row ? row.handDrawMode : null;
    const activation = ability.kind === "activated" ? fixedActivationMana(ability) : 0;
    if (activation === null && !cycling) {
      unknown("unquantified-activation");
      continue;
    }
    const land = face.cardTypes.includes("Land");
    if (!cycling && (face.hasVariableMana || (!land && !face.manaCost))) {
      unknown("unquantified-deployment");
      continue;
    }
    const mana = cycling
      ? cycling.activationMana
      : computeManaCostMv(face.manaCost) + (activation ?? 0);
    const instant =
      ability.kind === "activated" && "activationTiming" in ability
        ? ability.activationTiming === "priority"
        : face.cardTypes.includes("Instant") || card.keywords.includes("Flash");
    const factors = { mana, repeatable: row.repeatable, instant, scope: 1, quality: 1 };
    const value = (channel: RoleChannel, quality: number, scope = 1) =>
      assess(row, channel, { ...factors, quality, scope });
    if (effect === "timing-permission" || effect === "evasion") continue;
    if (
      effect === "player-protection" ||
      effect === "stack-redirection" ||
      ("family" in row && row.family === "protection")
    ) {
      unknown("unbound-protection-mode");
      continue;
    }
    if (effect === "reanimation") {
      value("recursion", q.reanimation);
      continue;
    }
    if (effect === "selection") {
      if (row.amount === null) {
        unknown("unquantified-selection-depth");
        continue;
      }
      value(
        "filtering",
        q.selection *
          Math.log2(
            1 + Math.min(row.amount, ROLE_EFFECTIVENESS_POLICY.selection.maximumDepthForUnits),
          ),
      );
      continue;
    }
    if (effect === "top-library-access") {
      if (!("topLibraryStatus" in row) || row.topLibraryStatus !== "bound") {
        unknown("unbound-top-library-access");
        continue;
      }
      value("resource-access", q.engineAccess);
      continue;
    }
    if (effect === "exile-access") {
      value("resource-access", q.engineAccess);
      continue;
    }
    if (effect === "stack-displacement") {
      const broadSpellTarget =
        "queries" in ability &&
        "queryKeys" in instruction &&
        ability.queries.some(
          (query) =>
            instruction.queryKeys.includes(query.queryKey) &&
            query.kind === "objects" &&
            query.location?.kind === "zone" &&
            query.location.zone === "stack" &&
            query.selection !== "source" &&
            (!query.qualifier || /^(?:target )?spells?\.?$/i.test(query.qualifier.trim())) &&
            query.objects.anyOf.some(
              (branch) =>
                branch.allOf.length > 0 &&
                branch.allOf.every(
                  (predicate) => predicate.kind === "object-kind" && predicate.value === "spell",
                ),
            ),
        );
      value("counterspell", q.bounce, broadSpellTarget ? 1 : q.narrow);
      continue;
    }
    if (effect === "activation-lock") {
      value("stax", 1);
      continue;
    }
    if (!("family" in row)) continue;
    if (row.family === "ramp") {
      const producer = byMana.get(row.definitionId);
      if (!producer) {
        if (
          row.operation !== "cost-reduction" ||
          !(basic.capabilityFeatures.costReductions ?? []).some((r) => r.oracleId === row.oracleId)
        ) {
          unknown("requires-mana-mode-or-reduction");
        }
        continue;
      }
      if (
        producer.nextTurnMainPhase !== null &&
        producer.nextTurnMainPhase >= 0 &&
        !producer.mode.consumesSource
      ) {
        value(
          "sustained-ramp",
          producer.nextTurnMainPhase * (producer.mode.creature ? q.manaCreature : q.permanentMana),
        );
      }
      if (producer.netOnDeployment > 0) value("burst-ramp", producer.netOnDeployment);
      if (producer.nextTurnMainPhase === null) unknown("conditional-untap");
      continue;
    }
    if (row.family === "draw-selection" && op === "draw") {
      if (row.subject !== "controller") {
        unknown("draw-beneficiary");
        continue;
      }
      if (cycling) {
        value("filtering", q.replacementDraw);
        value("hand-replenishment", Math.max(0, cycling.netCards));
        continue;
      }
      const count =
        row.amount ??
        ("count" in instruction && typeof instruction.count === "number"
          ? instruction.count
          : null);
      if (count === null) {
        if (scalingReferences) {
          const reference = scalingReferences.find(
            (reference) =>
              reference.oracleId === row.oracleId &&
              reference.definitionId === row.definitionId &&
              reference.locator === row.locator,
          );
          if (reference) {
            if (
              reference.status !== "unquantified" &&
              reference.meanReferenceHandNet !== null &&
              reference.lifeReferenceFactor !== null
            )
              value(
                "hand-replenishment",
                q.netDraw * reference.meanReferenceHandNet * reference.lifeReferenceFactor,
              );
            else for (const reason of reference.reasonCodes) unknown(reason);
            continue;
          }
        }
        if (!scaling.some((m) => m.definitionId === row.definitionId && m.locator === row.locator))
          unknown("variable-draw-amount");
        continue;
      }
      const resolvedChoice = triggerFactors?.find(
        (item) =>
          item.schemaVersion === "DrawTriggerFactors@4" &&
          item.oracleId === row.oracleId &&
          item.definitionId === row.definitionId &&
          item.locator === row.locator,
      );
      if (
        resolvedChoice?.schemaVersion === "DrawTriggerFactors@4" &&
        resolvedChoice.perCardChoiceReference
      ) {
        if (resolvedChoice.qualityFactor === null || resolvedChoice.perResolutionHandNet === null) {
          for (const reason of resolvedChoice.reasonCodes) unknown(reason);
          continue;
        }
        value(
          "hand-replenishment",
          Math.max(0, resolvedChoice.perResolutionHandNet) *
            (row.repeatable ? q.netDraw : q.singleEtbDraw) *
            resolvedChoice.qualityFactor,
        );
        if (resolvedChoice.perCardChoiceReference.selected.returnedCards > 0)
          value(
            "filtering",
            q.selection *
              Math.log2(
                1 +
                  Math.min(
                    1 + resolvedChoice.perCardChoiceReference.program.additionalDraws,
                    ROLE_EFFECTIVENESS_POLICY.selection.maximumDepthForUnits,
                  ),
              ),
          );
        continue;
      }
      const handMode = drawAccess.find(
        (mode) => mode.definitionId === row.definitionId && mode.locator === row.locator,
      );
      if (!handMode || handMode.perResolutionHandNet === null) {
        unknown("requires-hand-resource-accounting");
        continue;
      }
      const filteringQuality =
        handMode.selectionDepth !== null && handMode.selectionDepth > 0
          ? q.selection *
            Math.log2(
              1 +
                Math.min(
                  handMode.selectionDepth,
                  ROLE_EFFECTIVENESS_POLICY.selection.maximumDepthForUnits,
                ),
            )
          : q.replacementDraw;
      if (ability.kind === "spell" || handMode?.selfEntryDraw) {
        if (
          handMode?.firstResolutionHandNet === null ||
          handMode?.firstResolutionHandNet === undefined
        ) {
          unknown("requires-hand-resource-accounting");
          continue;
        }
        value("hand-replenishment", Math.max(0, handMode.firstResolutionHandNet) * q.netDraw);
        if (count > 0) value("filtering", filteringQuality);
      } else {
        const trigger = triggerFactors?.find(
          (item) =>
            item.oracleId === row.oracleId &&
            item.definitionId === row.definitionId &&
            item.locator === row.locator,
        );
        if (trigger && trigger.qualityFactor === null) {
          for (const reason of trigger.reasonCodes) unknown(reason);
          continue;
        }
        value(
          "hand-replenishment",
          Math.max(0, handMode.perResolutionHandNet) *
            (row.repeatable ? q.netDraw : q.singleEtbDraw) *
            (trigger?.qualityFactor ?? 1),
        );
        if (handMode.selectionDepth !== null && handMode.selectionDepth > 0)
          value("filtering", filteringQuality);
      }
      continue;
    }
    if (
      row.family === "draw-selection" &&
      ["scry", "surveil", "look-select", "reveal-select"].includes(op)
    ) {
      if (row.amount === null) {
        unknown("unquantified-selection-depth");
        continue;
      }
      value(
        "filtering",
        q.selection *
          Math.log2(
            1 + Math.min(row.amount, ROLE_EFFECTIVENESS_POLICY.selection.maximumDepthForUnits),
          ),
      );
      continue;
    }
    const text = statement || lines;
    if (row.family === "spot-removal" || row.family === "board-wipe") {
      // All removal credit comes from the selector- and payment-bound mode projection below.
      if (
        !interactionModes.some(
          (mode) =>
            mode.oracleId === row.oracleId &&
            mode.definitionId === row.definitionId &&
            mode.instructionLocators.includes(row.locator),
        )
      )
        unknown("unbound-removal-mode");
      continue;
    }
    if (row.family === "counterspell" && op === "counter") {
      const scope = /\bcounter target spell\b/i.test(lines) ? 1 : q.narrow;
      value("counterspell", /\bunless\b/i.test(lines) ? q.taxCounter : q.hardCounter, scope);
      continue;
    }
    if (row.family === "tutor" && op === "search") {
      const bound = tutorFacts?.find(
        (f) =>
          f.oracleId === row.oracleId &&
          f.definitionId === row.definitionId &&
          f.locator === row.locator,
      );
      if (tutorFacts) {
        const quality =
          bound?.destination === "battlefield"
            ? q.tutorBattlefield
            : bound?.destination === "hand"
              ? q.tutorHand
              : bound?.destination === "library-top"
                ? q.tutorTop
                : bound?.destination === "graveyard"
                  ? q.tutorGraveyard
                  : null;
        if (quality === null) {
          unknown("unbound-tutor-destination");
          continue;
        }
        value("tutor", quality);
        continue;
      }
      const quality = /\b(?:onto|to) the battlefield\b/i.test(lines)
        ? q.tutorBattlefield
        : /\b(?:into|to) your hand\b/i.test(lines)
          ? q.tutorHand
          : /\btop of (?:your library|it)\b/i.test(lines)
            ? q.tutorTop
            : /\binto your graveyard\b/i.test(lines)
              ? q.tutorGraveyard
              : null;
      if (quality !== null) {
        value("tutor", quality);
        continue;
      }
    }
    if (
      row.family === "stax" &&
      interactionModes.some(
        (mode) =>
          mode.oracleId === row.oracleId &&
          mode.definitionId === row.definitionId &&
          mode.instructionLocators.includes(row.locator) &&
          mode.effects.some((effect) => effect.zones.includes("graveyard")),
      )
    )
      continue;
    if (
      row.family === "stax" &&
      /\b(?:can't|cannot|only one|costs? .* more to cast)\b/i.test(lines)
    ) {
      value("stax", /\battack\b/i.test(lines) ? q.attackTax : 1);
      continue;
    }
    if (
      row.family === "recursion" &&
      /\bgraveyard\b/i.test(lines) &&
      /\b(?:to|into) your hand\b/i.test(lines)
    ) {
      value("recursion", q.recursionHand);
      continue;
    }
    unknown("unquantified-effect");
  }
  for (const mode of interactionModes) {
    if (lifecycleOwns(mode)) continue;
    if (mode.baseEffectiveness === null || mode.qualityFactor === null || mode.mana === null) {
      for (const reason of mode.unsupportedReasons)
        unsupported.push({
          oracleId: mode.oracleId,
          definitionId: mode.definitionId,
          locator: mode.locator,
          reason,
        });
      continue;
    }
    assess(mode, mode.channel, {
      mana: mode.mana,
      quality: mode.qualityFactor,
      scope: mode.scopeFactor,
      repeatable: mode.repeatable,
      instant: mode.instant,
    });
  }
  for (const mode of protectionModes) {
    if (
      stackModes?.some(
        (stack) =>
          stack.oracleId === mode.oracleId &&
          stack.definitionId === mode.definitionId &&
          mode.instructionLocators.every((locator) => stack.instructionLocators.includes(locator)),
      )
    )
      continue;
    if (mode.contributionOwner !== "deck-protection") continue;
    if (mode.baseEffectiveness === null || mode.qualityFactor === null || mode.mana === null) {
      for (const reason of mode.unsupportedReasons)
        unsupported.push({
          oracleId: mode.oracleId,
          definitionId: mode.definitionId,
          locator: mode.locator,
          reason,
        });
      continue;
    }
    assess(mode, "protection", {
      mana: mode.mana,
      quality: mode.qualityFactor,
      scope: mode.scopeFactor,
      repeatable: mode.repeatable,
      instant: mode.instant,
    });
  }
  for (const mode of stackModes ?? []) {
    if (mode.contributionOwner !== "deck-stack-interaction") continue;
    if (mode.baseEffectiveness === null || mode.qualityFactor === null || mode.mana === null) {
      for (const reason of mode.unsupportedReasons)
        unsupported.push({
          oracleId: mode.oracleId,
          definitionId: mode.definitionId,
          locator: mode.locator,
          reason,
        });
      continue;
    }
    assess(mode, "counterspell", {
      mana: mode.mana,
      quality: mode.qualityFactor,
      scope: mode.scopeFactor,
      repeatable: mode.repeatable,
      instant: mode.instant,
    });
  }
  for (const mode of lifecycleModes ?? []) {
    for (const value of mode.values) assess(mode, value.channel, value.factors);
    if (mode.status !== "reference-evaluated")
      for (const reason of mode.reasonCodes)
        unsupported.push({
          oracleId: mode.oracleId,
          definitionId: mode.definitionId,
          locator: mode.locator,
          reason,
        });
  }
  return { contributions, conditionalContributions, unsupported };
}

/** These phrases identify the searched object without adding a predicate to the typed selector. */
export function isDescriptiveSearchQualifier(qualifier: string | null) {
  return (
    qualifier !== null &&
    /^(?:a|one|the|that|chosen) card(?: (?:in your library|found while searching your library|found by this search))?\.?$/i.test(
      qualifier.trim(),
    )
  );
}

export function projectDrawScalingReferences(
  basic: Pick<RoleInputs, "cardFacts" | "intrinsicCapabilities">,
  scenario?: Parameters<typeof compileDrawScalingReferences>[2],
) {
  return compileDrawScalingReferences(basic, projectDrawScaling(basic as RoleInputs), scenario);
}

export function projectDrawTriggerFactors(basic: RoleInputs) {
  return compileDrawTriggerFactors(basic, projectDrawAccessModes(basic));
}

export function projectDrawTriggerFactorsV2(basic: RoleInputs) {
  return compileDrawTriggerFactorsV2(basic, projectDrawAccessModes(basic));
}

export function projectDrawTriggerFactorsV3(basic: RoleInputs) {
  return compileDrawTriggerFactorsV3(basic, projectDrawAccessModes(basic));
}

export function projectDrawTriggerFactorsV4(basic: RoleInputs) {
  return compileDrawTriggerFactorsV4(basic, projectDrawAccessModes(basic));
}
