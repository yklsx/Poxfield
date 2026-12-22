import { z } from "zod";
import { collectIntrinsicFacts } from "@/lib/analysis-v2/intrinsic-semantics/contracts";
import { declarationScopeSchema } from "@/lib/analysis-v2/intrinsic-semantics/rules-declarations";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import {
  capabilityProjectionRules,
  capabilityProjectionVersion,
  projectCardCapabilities,
} from "@/modules/data-foundation/semantics/capability-projection";
import { projectAnalysisContentIdentity } from "./analysis-content-identity";
import type { BasicAnalysisHandoff, IntrinsicCapabilitySet } from "./contracts";

const sha = z.string().regex(/^[a-f0-9]{64}$/);
const text = z.string().min(1);
const keys = z.array(text);
const face = z.number().int().nonnegative();
const quantity = z.number().int().positive();
const file = z.strictObject({ path: text, sha256: sha });
const roleKind = z.enum(["draw-selection", "tutor-recursion", "mana-acceleration", "interaction"]);
const subjectKind = z.enum(["controller", "opponent", "any", "unresolved"]);
const patternKind = z.enum([
  "per-cast",
  "per-trigger",
  "activation",
  "consumes-source",
  "continuous",
]);
const roleStatus = z.enum(["confirmed", "conditional", "unresolved"]);
const recipientCondition = z.strictObject({
  kind: z.enum(["controls-effect-target", "friend-designation"]),
  queryKey: text,
  queryPointer: text,
});
const cardIdentity = z.strictObject({
  oracleId: text,
  zone: z.enum(["main", "command"]),
  quantity,
  faceIndex: face,
});
const abilityIdentity = cardIdentity.extend({
  definitionId: text,
  locator: text,
  sourceLines: keys,
  ruleNumbers: keys,
  functionScope: declarationScopeSchema,
});
const alternative = abilityIdentity.extend({
  kind: z.literal("alternative-cast-cost"),
  spellQueryKey: text,
  window: z.literal("your-turn"),
  maximumPerTurn: quantity,
  limitScope: z.literal("source-object"),
  cost: z.strictObject({ kind: z.literal("life"), amount: z.literal("spell-mana-value") }),
  optional: z.literal(true),
  timing: z.literal("announce-on-cast"),
});
const modal = abilityIdentity.extend({
  choose: z.strictObject({ minimum: face, maximum: quantity, repeat: z.boolean(), timing: text }),
  modes: z.array(
    z.strictObject({
      id: text,
      clauses: keys,
      targets: keys,
      additionalCosts: z.array(z.strictObject({ kind: z.literal("mana"), symbols: keys })),
    }),
  ),
});
export const basicCapabilitySelectionSchema = z.strictObject({
  schemaVersion: z.literal("BasicCapabilitySelection@1"),
  projectionVersion: z.literal(capabilityProjectionVersion),
  ruleSourceSha256: z.literal(capabilityProjectionRules.sha256),
  evidence: file,
  projectionHash: sha,
  cardsHash: sha,
  snapshotHash: sha,
  semanticSelection: file.extend({ snapshotId: sha, receiptHash: sha }),
});
export const basicCapabilityFeaturesSchema = z.strictObject({
  schemaVersion: z.literal("BasicCapabilityFeatures@1"),
  selection: basicCapabilitySelectionSchema,
  rolePolicyVersion: z.literal("BasicRolePolicy@1"),
  analysisContentIdentity: z.strictObject({
    schemaVersion: z.literal("AnalysisContentIdentity@1"),
    analysisContentHash: sha,
    commanders: z.array(z.strictObject({ oracleId: text, quantity })),
    mainboard: z.array(z.strictObject({ oracleId: text, quantity })),
  }),
  roles: z.array(
    abilityIdentity.extend({
      roleId: sha,
      role: roleKind,
      operation: text,
      subject: subjectKind,
      pattern: patternKind,
      status: roleStatus,
      recipientCondition: recipientCondition.nullable(),
      queryKeys: keys,
      conditionPointers: keys,
      modeIds: keys,
      activationCosts: z.array(z.json()),
    }),
  ),
  roleTotals: z.array(z.strictObject({ role: roleKind, entities: face, oracles: face })),
  costOptions: z.array(
    cardIdentity.extend({
      kind: z.enum(["cast", "play-land", "transform-or-convert"]),
      permission: text,
      manaCost: z.string().nullable(),
      normalZone: z.literal("hand").nullable(),
      timing: z.enum(["instant", "main-phase"]).nullable(),
      manaValueFromFace: face.nullable(),
      fromFaceIndex: face.nullable(),
      exclusivityGroup: text.nullable(),
      factsLocators: keys,
      ruleNumbers: keys,
    }),
  ),
  costAlternatives: z.array(alternative),
  modalOptions: z.array(modal),
  manaSources: z.array(
    abilityIdentity.extend({
      production: z.object({ kind: text }).catchall(z.json()),
      pattern: patternKind,
      activationCosts: z.array(z.json()),
      subject: subjectKind,
      status: roleStatus,
      sourceKind: z.enum(["land", "permanent", "nonpermanent"]),
      resolution: z.enum(["stack", "mana-ability"]).nullable(),
      activationTiming: text.nullable(),
      conditions: z.strictObject({
        pointers: keys,
        sourceObjectQueries: keys,
        quantityKeys: keys,
        modeIds: keys,
      }),
      entry: z
        .discriminatedUnion("kind", [
          z.strictObject({
            kind: z.literal("entry-replacement"),
            result: text,
            choice: z.json(),
            definitionId: text,
            locator: text,
          }),
          z.strictObject({
            kind: z.literal("unprojected-entry"),
            definitionId: text,
            locator: text,
          }),
        ])
        .nullable(),
    }),
  ),
  coverage: z.array(
    abilityIdentity.extend({
      reason: z.enum([
        "unprojected-expression",
        "unresolved-role-subject",
        "unresolved-zone-movement",
        "opponent-beneficiary",
      ]),
      queryKeys: keys.optional(),
    }),
  ),
});
type Features = z.infer<typeof basicCapabilityFeaturesSchema>;
type Role = z.infer<typeof roleKind>;
type Subject = z.infer<typeof subjectKind>;
type Ability = IntrinsicCapabilitySet["cards"][number]["profile"]["abilities"][number];
type Declaration = Extract<Ability, { conditions: unknown }>;
type ProfileInput = Pick<
  BasicAnalysisHandoff,
  "snapshot" | "cardFacts" | "semanticSelection" | "intrinsicCapabilities"
>;

const straightforwardRoles: Readonly<Record<string, Role>> = {
  draw: "draw-selection",
  scry: "draw-selection",
  "reveal-select": "draw-selection",
  "reveal-until": "draw-selection",
  search: "tutor-recursion",
  "add-mana": "mana-acceleration",
  "additional-land-play": "mana-acceleration",
  "cost-reduction": "mana-acceleration",
};
const interactionOperations = new Set([
  "counter",
  "destroy",
  "exile-linked",
  "goad",
  "attack-restriction",
  "phase-out",
  "sacrifice",
  "discard",
]);

export function classifyRole(
  operation: string,
  subject: Subject,
  zones: readonly string[],
  destination?: string,
): Role[] {
  const direct = straightforwardRoles[operation];
  if (direct) return subject === "opponent" ? [] : [direct];
  if (operation === "move-zone") {
    if (
      subject === "controller" &&
      zones.includes("graveyard") &&
      (destination === "hand" || destination === "battlefield")
    )
      return ["tutor-recursion"];
    return subject === "opponent" &&
      zones.some((zone) => zone === "stack" || zone === "battlefield")
      ? ["interaction"]
      : [];
  }
  if (operation === "sacrifice" || operation === "discard")
    return subject === "opponent" ? ["interaction"] : [];
  if (interactionOperations.has(operation) && (subject === "opponent" || subject === "any"))
    return ["interaction"];
  return [];
}

function roleSubject(
  queries: readonly Declaration["queries"][number][],
  legacyPlayer?: string,
): Subject {
  const subjects = new Set(
    queries.map((query) => (query.kind === "players" ? query.players : query.perspective)),
  );
  const opponent =
    subjects.has("opponent") || subjects.has("each-opponent") || subjects.has("target-opponent");
  if (subjects.has("any") || subjects.has("each-player") || (opponent && subjects.has("you")))
    return "any";
  if (opponent) return "opponent";
  if (subjects.has("you") || legacyPlayer === "you") return "controller";
  return "unresolved";
}

function effectSubject(
  operation: string,
  queries: readonly Declaration["queries"][number][],
  statement: string,
  legacyPlayer?: string,
): Subject {
  if (operation === "search") {
    return roleSubject(
      queries.filter(
        (query) =>
          query.kind === "objects" &&
          ((query.location.kind === "zone" && query.location.zone === "library") ||
            (query.location.kind === "zones" &&
              query.location.zones.length === 1 &&
              query.location.zones[0] === "library")),
      ),
      legacyPlayer,
    );
  }
  if (operation === "draw" || operation === "add-mana") {
    const players = queries.filter((query) => query.kind === "players");
    const explicit = roleSubject(players, legacyPlayer);
    if (explicit !== "unresolved") return explicit;
    if (
      operation === "draw" &&
      /\b(?:you (?:may )?draw|draw (?:a|one|x|\d+)|controller draws)\b/i.test(statement) &&
      !/\b(?:target player|each player|all players|opponents?) (?:may )?draws?\b/i.test(statement)
    )
      return "controller";
    if (
      operation === "add-mana" &&
      /\b(?:add|adds)\b/i.test(statement) &&
      !/\b(?:target player|each player|all players|opponents?) (?:may )?adds?\b/i.test(statement)
    )
      return "controller";
    return "unresolved";
  }
  if (
    (operation === "additional-land-play" || operation === "cost-reduction") &&
    /\b(?:you (?:may play|cast)|this spell costs)\b/i.test(statement)
  )
    return "controller";
  return roleSubject(queries, legacyPlayer);
}

function linkedSearchRecipient(
  operation: string,
  ability: Ability,
  queries: readonly Declaration["queries"][number][],
  statement: string,
  abilityPointer: string,
) {
  if (operation !== "search" || !("queries" in ability)) return null;
  const friendQueries = queries.filter(
    (query) =>
      query.kind === "objects" &&
      query.perspective === "chosen-player" &&
      query.relation === "owned-by" &&
      query.qualifier?.includes("designated as a friend"),
  );
  if (
    friendQueries.length === 1 &&
    /\beach player chosen as a friend searches\b/i.test(statement)
  ) {
    const queryKey = friendQueries[0].queryKey;
    const queryIndex = ability.queries.findIndex((query) => query.queryKey === queryKey);
    return {
      subject: "any",
      status: "conditional",
      condition: {
        kind: "friend-designation",
        queryKey,
        queryPointer: `${abilityPointer}/queries/${queryIndex}`,
      },
    } as const;
  }
  const followsTarget =
    queries.some(
      (query) => query.kind === "objects" && query.perspective === "target-controller",
    ) || /\bthat (?:creature|permanent|land|object)\S* controller\b/i.test(statement);
  if (!followsTarget) return null;
  const targets = ability.queries.flatMap((query, index) =>
    query.kind === "objects" && query.selection === "target" ? [{ query, index }] : [],
  );
  const linked = targets.filter(({ query }) =>
    queries.some((item) => item.queryKey === query.queryKey),
  );
  const candidates = linked.length ? linked : targets;
  if (candidates.length !== 1 || candidates[0].query.relation === "owned-by") {
    return { subject: "unresolved", status: "unresolved", condition: null } as const;
  }
  const { query, index } = candidates[0];
  const subject = roleSubject([query]);
  if (subject !== "any")
    return {
      subject,
      status: subject === "controller" ? "confirmed" : "unresolved",
      condition: null,
    } as const;
  return {
    subject,
    status: "conditional",
    condition: {
      kind: "controls-effect-target",
      queryKey: query.queryKey,
      queryPointer: `${abilityPointer}/queries/${index}`,
    },
  } as const;
}

function pattern(ability: Ability): z.infer<typeof patternKind> {
  if (ability.kind !== "activated")
    return { spell: "per-cast", triggered: "per-trigger", static: "continuous" }[
      ability.kind
    ] as z.infer<typeof patternKind>;
  const consumes = ability.costs.some((cost) => {
    if (cost.kind === "sacrifice-source" || cost.kind === "exile-source") return true;
    if (
      !("queryKey" in cost) ||
      !("queries" in ability) ||
      !["discard", "sacrifice", "exile"].includes(cost.kind)
    )
      return false;
    const query = ability.queries.find((entry) => entry.queryKey === cost.queryKey);
    return (
      query?.kind === "objects" &&
      (query.selection === "source" ||
        query.objects.anyOf.every((branch) =>
          branch.allOf.some(
            (predicate) => predicate.kind === "source-relation" && predicate.value === "source",
          ),
        ))
    );
  });
  return consumes ? "consumes-source" : "activation";
}

function zoneNames(queries: readonly Declaration["queries"][number][]) {
  return [
    ...new Set(
      queries.flatMap((query) =>
        query.kind !== "objects"
          ? []
          : query.location.kind === "zone"
            ? [query.location.zone]
            : query.location.kind === "zones"
              ? query.location.zones
              : [],
      ),
    ),
  ];
}

function movementDestination(statement: string) {
  if (/\b(?:to|into) (?:your|their|its owner['’]s) hand\b/i.test(statement)) return "hand";
  if (/\b(?:to|onto) the battlefield\b/i.test(statement)) return "battlefield";
  return undefined;
}

export function deriveBasicCapabilityFeatures(input: ProfileInput, rawSelection: unknown) {
  const selection = basicCapabilitySelectionSchema.parse(rawSelection);
  if (selection.snapshotHash !== input.snapshot.contentHash)
    throw new Error("Capability projection snapshot mismatch.");
  if (
    hash(selection.semanticSelection) !== hash(input.semanticSelection) ||
    selection.semanticSelection.snapshotId !== input.intrinsicCapabilities.semanticSnapshotId ||
    selection.semanticSelection.receiptHash !== input.intrinsicCapabilities.receiptHash
  ) {
    throw new Error("Capability projection semantic selection mismatch.");
  }
  const cardsById = new Map(input.cardFacts.map((card) => [card.oracleId, card]));
  const facts = collectIntrinsicFacts(input.cardFacts);
  if (
    facts.length !== cardsById.size ||
    facts.length !== input.cardFacts.length ||
    facts.length !== input.intrinsicCapabilities.cards.length
  )
    throw new Error("Capability projection Oracle coverage mismatch.");
  const projections = input.intrinsicCapabilities.cards.map((card, index) =>
    projectCardCapabilities({ facts: facts[index], card }),
  );
  if (selection.cardsHash !== hash(projections))
    throw new Error("Capability projection content hash mismatch.");

  const roles: Features["roles"] = [],
    costOptions: Features["costOptions"] = [];
  const costAlternatives: Features["costAlternatives"] = [],
    modalOptions: Features["modalOptions"] = [];
  const manaSources: Features["manaSources"] = [],
    coverage: Features["coverage"] = [];
  const counts = new Map<Role, Map<string, number>>();
  for (const [cardIndex, projected] of projections.entries()) {
    const fact = cardsById.get(projected.oracleId)!;
    const card = input.intrinsicCapabilities.cards[cardIndex];
    const identity = { oracleId: fact.oracleId, zone: fact.zone, quantity: fact.quantity };
    const actions = projected.actions;
    if (actions.status !== "supported")
      throw new Error(`Required face action coverage missing: ${fact.oracleId}`);
    const exclusivityGroup = actions.faces.length > 1 ? fact.oracleId : null;
    for (const face of actions.faces)
      for (const option of face.actions) {
        costOptions.push({
          ...identity,
          faceIndex: face.faceIndex,
          kind: option.kind,
          permission: option.permission,
          manaCost: option.kind === "cast" ? option.manaCost : null,
          timing: option.kind === "cast" ? option.timing : null,
          manaValueFromFace: option.kind === "cast" ? option.manaValueFromFace : null,
          fromFaceIndex: option.kind === "transform-or-convert" ? option.fromFaceIndex : null,
          normalZone: "normalZone" in option ? option.normalZone : null,
          exclusivityGroup,
          factsLocators: face.factsLocators,
          ruleNumbers: [...actions.rules],
        });
      }

    for (const [abilityIndex, ability] of card.profile.abilities.entries()) {
      const origin = projected.abilities[abilityIndex];
      const bound = {
        ...identity,
        faceIndex: origin.faceIndex,
        definitionId: origin.definitionId,
        sourceLines: origin.sourceLines,
        ruleNumbers: origin.ruleNumbers,
        functionScope: origin.functionScope,
      };
      const activationCosts = ability.kind === "activated" ? ability.costs : [];
      const usePattern = pattern(ability);
      const expressions = projected.expressions.filter(
        (expression) => expression.evidence.definitionId === origin.definitionId,
      );
      const modal = expressions.find((expression) => expression.kind === "modal");
      for (const expression of expressions) {
        const evidence = {
          ...bound,
          locator: expression.evidence.locator,
          ruleNumbers: [...expression.evidence.ruleNumbers],
        };
        if (expression.kind === "modal")
          modalOptions.push({
            ...evidence,
            choose: expression.choose,
            modes: expression.modes.map((mode) => ({
              ...mode,
              clauses: [...mode.clauses],
              targets: [...mode.targets],
            })),
          });
        if (expression.kind === "alternative-cast-cost")
          costAlternatives.push({
            ...evidence,
            kind: expression.kind,
            spellQueryKey: expression.spellQueryKey,
            window: expression.window,
            maximumPerTurn: expression.maximumPerTurn,
            limitScope: expression.limitScope,
            cost: expression.cost,
            optional: expression.optional,
            timing: expression.timing,
          });
      }
      for (const { evidence } of projected.coverage.filter(
        (entry) =>
          entry.status === "unprojected" && entry.evidence.definitionId === origin.definitionId,
      )) {
        coverage.push({ ...bound, locator: evidence.locator, reason: "unprojected-expression" });
      }
      if (!("instructions" in ability)) continue;
      const conditionPointers =
        "conditions" in ability
          ? ability.conditions.map((_, index) => `${origin.pointer}/conditions/${index}`)
          : [];
      for (const [index, instruction] of ability.instructions.entries()) {
        const operation = "operation" in instruction ? instruction.operation : instruction.kind;
        const queryKeys = "queryKeys" in instruction ? instruction.queryKeys : [];
        if (
          operation === "reveal-select" &&
          queryKeys.length &&
          ability.instructions
            .slice(0, index)
            .some(
              (earlier) =>
                "operation" in earlier &&
                earlier.operation === "search" &&
                queryKeys.every((key) => earlier.queryKeys.includes(key)),
            )
        )
          continue;
        const queries =
          "queries" in ability
            ? ability.queries.filter((query) => queryKeys.includes(query.queryKey))
            : [];
        const statement = "statement" in instruction ? instruction.statement : "";
        const locator = `${origin.pointer}/instructions/${index}`;
        const linkedRecipient = linkedSearchRecipient(
          operation,
          ability,
          queries,
          statement,
          origin.pointer,
        );
        const subject =
          linkedRecipient?.subject ??
          effectSubject(
            operation,
            queries,
            statement,
            "player" in instruction ? instruction.player : undefined,
          );
        const evidence = { ...bound, locator };
        const modeIds =
          "clauseKey" in instruction
            ? (modal?.modes
                .filter((mode) => mode.clauses.includes(instruction.clauseKey))
                .map((mode) => mode.id) ?? [])
            : [];
        const zones = zoneNames(queries);
        const destination = movementDestination(statement);
        const rolesForClause = classifyRole(operation, subject, zones, destination);
        if (
          operation === "search" &&
          "placements" in instruction &&
          instruction.placements.some((placement) => placement.to === "battlefield") &&
          instruction.objects.anyOf.every((branch) =>
            branch.allOf.some(
              (predicate) => predicate.kind === "card-type" && predicate.value === "Land",
            ),
          )
        ) {
          rolesForClause.push("mana-acceleration");
        }
        if (
          expressions.some(
            (expression) =>
              expression.kind === "linked-exile-copy" && expression.evidence.locator === locator,
          )
        ) {
          rolesForClause.push("tutor-recursion");
        }
        if (subject === "opponent" && straightforwardRoles[operation]) {
          coverage.push({ ...evidence, reason: "opponent-beneficiary", queryKeys });
        }
        if (
          rolesForClause.length === 0 &&
          operation === "move-zone" &&
          (!zones.length ||
            subject === "unresolved" ||
            (zones.includes("graveyard") && !destination))
        ) {
          coverage.push({ ...evidence, reason: "unresolved-zone-movement" });
        }
        const includesController =
          subject === "controller" ||
          ((operation === "draw" || operation === "add-mana") &&
            queries.some(
              (query) =>
                query.kind === "players" &&
                (query.players === "you" || query.players === "each-player"),
            ));
        const beneficiaryStatus =
          linkedRecipient?.status ?? (includesController ? "confirmed" : "unresolved");
        for (const role of rolesForClause) {
          const status = role === "interaction" ? "confirmed" : beneficiaryStatus;
          roles.push({
            ...evidence,
            role,
            roleId: hash({
              oracleId: fact.oracleId,
              locator,
              definitionId: origin.definitionId,
              role,
            }),
            operation,
            subject,
            status,
            recipientCondition: linkedRecipient?.condition ?? null,
            pattern: usePattern,
            queryKeys,
            conditionPointers,
            modeIds,
            activationCosts,
          });
          if (status !== "confirmed") continue;
          const entities = counts.get(role) ?? new Map();
          entities.set(fact.oracleId, fact.quantity);
          counts.set(role, entities);
        }
        if (
          subject === "unresolved" &&
          (rolesForClause.length > 0 || interactionOperations.has(operation))
        ) {
          coverage.push({ ...evidence, reason: "unresolved-role-subject", queryKeys });
        }
        if (operation === "add-mana" && subject !== "opponent" && "production" in instruction) {
          const production = instruction.production;
          const cardTypes = fact.faces[origin.faceIndex].cardTypes;
          const sourceKind = cardTypes.includes("Land")
            ? "land"
            : cardTypes.some((type) => type === "Instant" || type === "Sorcery")
              ? "nonpermanent"
              : "permanent";
          const selfEntry = projected.expressions.find(
            (expression) =>
              expression.kind === "entry-replacement" &&
              expression.sourceWindow === "as-source-enters" &&
              expression.evidence.faceIndex === origin.faceIndex,
          );
          const otherEntry = projected.coverage.find(
            (entry) =>
              entry.status === "unprojected" &&
              entry.evidence.faceIndex === origin.faceIndex &&
              (entry.kind === "enter-tapped" ||
                (entry.kind === "replacement-effect" &&
                  entry.evidence.ruleNumbers.includes("113.6h"))),
          );
          const entry =
            selfEntry && selfEntry.kind === "entry-replacement"
              ? {
                  kind: selfEntry.kind,
                  result: selfEntry.result,
                  choice: selfEntry.choice,
                  definitionId: selfEntry.evidence.definitionId,
                  locator: selfEntry.evidence.locator,
                }
              : otherEntry
                ? {
                    kind: "unprojected-entry" as const,
                    definitionId: otherEntry.evidence.definitionId,
                    locator: otherEntry.evidence.locator,
                  }
                : null;
          manaSources.push({
            ...evidence,
            production,
            pattern: usePattern,
            activationCosts,
            entry,
            sourceKind,
            subject,
            status: beneficiaryStatus,
            activationTiming: ability.kind === "activated" ? ability.activationTiming : null,
            resolution: ability.kind === "activated" ? ability.resolution : null,
            conditions: {
              pointers: conditionPointers,
              sourceObjectQueries:
                "queryKey" in production && typeof production.queryKey === "string"
                  ? [production.queryKey]
                  : queryKeys,
              quantityKeys: "quantityKeys" in instruction ? instruction.quantityKeys : [],
              modeIds,
            },
          });
        }
      }
    }
  }
  const roleTotals = roleKind.options.map((role) => {
    const entities = counts.get(role) ?? new Map<string, number>();
    return {
      role,
      entities: [...entities.values()].reduce((sum, value) => sum + value, 0),
      oracles: entities.size,
    };
  });
  return basicCapabilityFeaturesSchema.parse({
    schemaVersion: "BasicCapabilityFeatures@1",
    selection,
    rolePolicyVersion: "BasicRolePolicy@1",
    analysisContentIdentity: projectAnalysisContentIdentity(input.snapshot),
    roles,
    roleTotals,
    costOptions,
    costAlternatives,
    modalOptions,
    manaSources,
    coverage,
  });
}
