import { z } from "zod";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";

export const RESOURCE_ACCESS_PROJECTION_POLICY = Object.freeze({
  version: "ResourceAccessProjectionPolicy@1",
  sourceLink: "same-ability-unique-exile-producer-or-source-object",
  capacity: "nominal-upper-bound-not-realized-output",
  chosenCard: "bound-choice-required",
  perPlayer: "symbolic-no-assumed-player-count",
  payment: "same-access-query",
  duration: "preserve-declaration",
  unknownCapacity: "null-not-zero",
});

type Ability = {
  abilityKey: string;
  kind: string;
  origin: { faceIndex: number; lineIndexes: readonly number[] };
  instructions?: readonly unknown[];
  queries?: readonly unknown[];
  quantities?: readonly unknown[];
  costs?: readonly unknown[];
  conditions?: readonly unknown[];
  events?: readonly unknown[];
  functionScope?: unknown;
  limit?: unknown;
};
type Input = {
  cardFacts: readonly {
    oracleId: string;
    faces: readonly {
      faceIndex: number;
      manaCost: string | null;
      abilityLines: readonly {
        lineIndex: number;
        text: string;
        evidence: { evidenceId: string };
      }[];
    }[];
  }[];
  intrinsicCapabilities: {
    cards: readonly {
      oracleId: string;
      profileHash: string;
      semanticKey: string;
      profile: { abilities: readonly Ability[] };
      abilities: readonly { key: string; pointer: string; definitionId: string }[];
    }[];
  };
};
const instructionSchema = z.object({
  operation: z.string(),
  statement: z.string(),
  queryKeys: z.array(z.string()),
  quantityKeys: z.array(z.string()),
  duration: z.string(),
});
const querySchema = z.object({
  queryKey: z.string(),
  kind: z.string(),
  location: z.unknown().optional(),
  selection: z.string().optional(),
  perspective: z.string().optional(),
  qualifier: z.string().nullable().optional(),
  objects: z.unknown().optional(),
});
type Query = z.infer<typeof querySchema>;
const natural = z.number().int().nonnegative(),
  text = z.string().min(1),
  sha = z.string().regex(/^[a-f0-9]{64}$/);
export const resourceAccessModeSchema = z
  .strictObject({
    schemaVersion: z.literal("ResourceAccessMode@1"),
    visibility: z.literal("internal"),
    policyHash: sha,
    oracleId: text,
    faceIndex: natural,
    definitionId: text,
    locator: text,
    profileHash: sha,
    semanticKey: sha,
    evidenceIds: z.array(text).min(1),
    permission: z.enum(["cast", "play"]),
    permissionStatement: text,
    sourceZones: z.array(text).min(1),
    allowsLandPlay: z.boolean(),
    selectorRefs: z.array(text),
    sourceLocators: z.array(text),
    selectionLocators: z.array(text),
    quantityRefs: z.array(text),
    nominalCardsExiled: natural.nullable(),
    nominalAccessibleCards: natural.nullable(),
    cardinalityStatus: z.enum(["fixed-capacity", "per-player-upper-bound", "unresolved"]),
    perPlayerMaximum: natural.nullable(),
    playerScope: z.enum(["each-player", "each-opponent"]).nullable(),
    castingPayment: z.enum(["normal-cost", "without-mana-cost", "unresolved"]),
    paymentLocators: z.array(text),
    timingPermission: z.enum(["normal-timing", "resolution-step", "unresolved"]),
    duration: text,
    functionScope: z.unknown(),
    limit: z.unknown(),
    deploymentCost: z.string().nullable(),
    costRefs: z.array(text),
    conditionRefs: z.array(text),
    conditionStatements: z.array(text),
    eventRefs: z.array(text),
    runtimePrerequisites: z.array(text),
    reasonCodes: z.array(text),
  })
  .superRefine((mode, context) => {
    if (
      (mode.cardinalityStatus === "fixed-capacity") !== (mode.nominalAccessibleCards !== null) ||
      (mode.cardinalityStatus === "per-player-upper-bound") !== (mode.perPlayerMaximum !== null) ||
      (mode.nominalCardsExiled !== null &&
        mode.nominalAccessibleCards !== null &&
        mode.nominalAccessibleCards > mode.nominalCardsExiled)
    ) {
      context.addIssue({
        code: "custom",
        message: "Access capacity status and source bounds do not reconcile",
      });
    }
  });
type Mode = z.infer<typeof resourceAccessModeSchema>;
function zones(query: Query): string[] {
  if (query.kind !== "objects" || !query.location || typeof query.location !== "object") return [];
  const location = query.location;
  if (
    "kind" in location &&
    location.kind === "zone" &&
    "zone" in location &&
    typeof location.zone === "string"
  )
    return [location.zone];
  if (
    "kind" in location &&
    location.kind === "zones" &&
    "zones" in location &&
    Array.isArray(location.zones) &&
    location.zones.every((zone) => typeof zone === "string")
  )
    return location.zones;
  return [];
}
function statement(value: unknown) {
  return typeof value === "object" &&
    value !== null &&
    "statement" in value &&
    typeof value.statement === "string"
    ? value.statement
    : "";
}
const landExclusionSchema = z.object({
  anyOf: z
    .array(
      z.object({
        allOf: z.array(
          z.object({
            kind: z.string(),
            operator: z.string().optional(),
            value: z.unknown().optional(),
          }),
        ),
      }),
    )
    .min(1),
});
function explicitlyExcludesLand(query: Query) {
  const selector = landExclusionSchema.safeParse(query.objects);
  return (
    selector.success &&
    selector.data.anyOf.every((branch) =>
      branch.allOf.some(
        (predicate) =>
          predicate.kind === "card-type" &&
          predicate.value === "Land" &&
          predicate.operator === "is-not",
      ),
    )
  );
}
function literalCardCount(value: string, kind: "source" | "choice") {
  const words: Record<string, number> = {
    a: 1,
    an: 1,
    zero: 0,
    one: 1,
    two: 2,
    three: 3,
    four: 4,
    five: 5,
    six: 6,
    seven: 7,
    eight: 8,
    nine: 9,
    ten: 10,
  };
  const number = "(zero|one|two|three|four|five|six|seven|eight|nine|ten|a|an|\\d+)";
  if (kind === "source" && /\buntil\b/i.test(value)) return null;
  const match =
    kind === "choice"
      ? new RegExp("\\bchoose " + number + "(?: cards?\\b| of\\b)", "i").exec(value)
      : (new RegExp("\\btop " + number + " cards?\\b", "i").exec(value) ??
        new RegExp("\\bexiles? (?:up to )?" + number + " cards?\\b", "i").exec(value));
  if (match) {
    const count = words[match[1].toLowerCase()] ?? Number(match[1]);
    return Number.isSafeInteger(count) ? count : null;
  }
  return kind === "source" && /\btop card\b/i.test(value) ? 1 : null;
}

/** Nominal source capacities and permission facts. No card becomes a hand card,
 * land drop, paid spell, trigger occurrence or realized gain through this projection. */
export function projectResourceAccessModes(input: Input): Mode[] {
  const result: Mode[] = [],
    facts = new Map(input.cardFacts.map((fact) => [fact.oracleId, fact]));
  for (const card of input.intrinsicCapabilities.cards) {
    const fact = facts.get(card.oracleId);
    for (const [ai, ability] of card.profile.abilities.entries()) {
      const pointer = "/abilities/" + ai;
      const instructions = (ability.instructions ?? []).map((value, index) => ({
        parsed: instructionSchema.safeParse(value),
        index,
      }));
      for (const { parsed, index: ii } of instructions) {
        if (
          !parsed.success ||
          !["cast-permission", "play-permission"].includes(parsed.data.operation)
        )
          continue;
        const instruction = parsed.data,
          queries = (ability.queries ?? [])
            .map((value, index) => ({ parsed: querySchema.safeParse(value), index }))
            .flatMap(({ parsed, index }) => (parsed.success ? [{ ...parsed.data, index }] : []));
        const access = queries.filter(
          (query) =>
            instruction.queryKeys.includes(query.queryKey) &&
            zones(query).some((zone) =>
              ["exile", "graveyard", "library", "command"].includes(zone),
            ),
        );
        if (!access.length) continue;
        if (!fact || hash(card.profile) !== card.profileHash)
          throw new Error("Resource access profile binding mismatch");
        const face = fact.faces.find((face) => face.faceIndex === ability.origin.faceIndex);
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
                pointer,
              }) ||
          !face ||
          !ability.origin.lineIndexes.length
        )
          throw new Error("Resource access definition or face binding mismatch");
        const evidenceIds = ability.origin.lineIndexes.map((index) => {
          const line = face.abilityLines.find((line) => line.lineIndex === index);
          if (!line) throw new Error("Resource access evidence binding mismatch");
          return line.evidence.evidenceId;
        });
        const sourceZones = [...new Set(access.flatMap(zones))].sort(),
          quantityRefs = new Set<string>(),
          reasonCodes: string[] = [];
        const linkedSource = access.every(
          (query) =>
            query.selection !== "target" &&
            query.selection !== "up-to" &&
            /\b(?:exiled (?:this way|by this spell)|those exiled cards?|the exiled cards?)\b/i.test(
              query.qualifier ?? instruction.statement,
            ),
        );
        const count = (keys: string[]) => {
          const values = (ability.quantities ?? [])
            .map((value, index) => ({ value, index }))
            .filter(
              ({ value }) =>
                typeof value === "object" &&
                value !== null &&
                "quantityKey" in value &&
                keys.includes(String(value.quantityKey)),
            );
          for (const entry of values) quantityRefs.add(pointer + "/quantities/" + entry.index);
          if (values.length !== 1) return null;
          const value = values[0].value;
          return typeof value === "object" &&
            value !== null &&
            "kind" in value &&
            value.kind === "constant" &&
            "value" in value &&
            typeof value.value === "number" &&
            Number.isSafeInteger(value.value) &&
            value.value >= 0
            ? value.value
            : null;
        };
        const checkedCount = (
          declaration: z.infer<typeof instructionSchema>,
          kind: "source" | "choice",
        ) => {
          const declared = count(declaration.quantityKeys),
            printed = literalCardCount(declaration.statement, kind);
          if (declared !== null && printed !== null && declared !== printed)
            reasonCodes.push(
              kind === "source" ? "source-card-count-conflict" : "choice-card-count-conflict",
            );
          return declared !== null && printed === declared ? declared : null;
        };
        // Preserve other quantity references without treating selector thresholds as card counts.
        for (const [index, quantity] of (ability.quantities ?? []).entries())
          if (
            typeof quantity === "object" &&
            quantity !== null &&
            "quantityKey" in quantity &&
            instruction.quantityKeys.includes(String(quantity.quantityKey))
          )
            quantityRefs.add(pointer + "/quantities/" + index);
        // Source amounts and choice limits remain distinct; a permission's quantity
        // can instead be a mana-value threshold and is not assumed to count cards.
        const producers = instructions.flatMap(({ parsed, index }) =>
          parsed.success &&
          index < ii &&
          ["move-zone", "exile-linked"].includes(parsed.data.operation) &&
          /\bexiles?\b/i.test(parsed.data.statement) &&
          queries.some(
            (query) =>
              parsed.data.queryKeys.includes(query.queryKey) && zones(query).includes("library"),
          )
            ? [{ instruction: parsed.data, index }]
            : [],
        );
        const choices = instructions.flatMap(({ parsed, index }) =>
          parsed.success &&
          index < ii &&
          parsed.data.operation === "choice" &&
          access.some((query) => parsed.data.queryKeys.includes(query.queryKey))
            ? [{ instruction: parsed.data, index }]
            : [],
        );
        let nominalCardsExiled: number | null = null,
          nominalAccessibleCards: number | null = null,
          perPlayerMaximum: number | null = null;
        let playerScope: Mode["playerScope"] = null;
        let cardinalityStatus: Mode["cardinalityStatus"] = "unresolved";
        if (access.every((query) => query.selection === "source")) {
          nominalAccessibleCards = 1;
          cardinalityStatus = "fixed-capacity";
        } else if (
          producers.length === 1 &&
          linkedSource &&
          sourceZones.every((zone) => zone === "exile")
        ) {
          const libraryQueries = queries.filter(
            (query) =>
              producers[0].instruction.queryKeys.includes(query.queryKey) &&
              zones(query).includes("library"),
          );
          const sourceCount = checkedCount(producers[0].instruction, "source");
          const perspective = libraryQueries.length === 1 ? libraryQueries[0].perspective : null;
          playerScope =
            perspective === "each-player" || perspective === "each-opponent" ? perspective : null;
          nominalCardsExiled =
            libraryQueries.length !== 1 || (playerScope && sourceCount !== 0) ? null : sourceCount;
          nominalAccessibleCards = nominalCardsExiled;
          if (choices.length === 1) {
            const chosen = checkedCount(choices[0].instruction, "choice");
            nominalAccessibleCards =
              chosen === null
                ? null
                : nominalCardsExiled === null
                  ? chosen
                  : Math.min(chosen, nominalCardsExiled);
          } else if (choices.length > 1 || access.some((query) => query.selection === "chosen")) {
            nominalAccessibleCards = null;
            reasonCodes.push("unbound-card-selection-limit");
          }
          if (nominalAccessibleCards !== null) cardinalityStatus = "fixed-capacity";
          else if (!choices.length && playerScope && libraryQueries.length === 1) {
            const untilOne =
              /\beach (?:player|opponent) exiles?\b[^.]*\buntil (?:they|that player|that opponent) exiles? (?:a|an) [^.]*\bcard\b/i.test(
                producers[0].instruction.statement,
              );
            perPlayerMaximum = sourceCount ?? (untilOne ? 1 : null);
            if (perPlayerMaximum !== null) cardinalityStatus = "per-player-upper-bound";
            reasonCodes.push("player-count-and-library-contents-required");
          } else reasonCodes.push("unquantified-source-capacity");
        } else
          reasonCodes.push(
            producers.length > 1 ? "ambiguous-exile-source" : "unbound-access-source",
          );
        const alternatives = instructions.flatMap(({ parsed, index }) =>
          parsed.success &&
          parsed.data.operation === "alternative-cost" &&
          /\bwithout paying\b[^.]*\bmana costs?\b/i.test(parsed.data.statement)
            ? [{ instruction: parsed.data, index }]
            : [],
        );
        const linkedPayment = alternatives.filter((candidate) =>
          access.some((query) => candidate.instruction.queryKeys.includes(query.queryKey)),
        );
        const directFree = /\b(?:cast|play)\b[^.]*\bwithout paying\b[^.]*\bmana costs?\b/i.test(
          instruction.statement,
        );
        const castingPayment: Mode["castingPayment"] =
          directFree || linkedPayment.length === 1
            ? "without-mana-cost"
            : alternatives.length || /\bwithout paying\b/i.test(instruction.statement)
              ? "unresolved"
              : "normal-cost";
        if (castingPayment === "unresolved") reasonCodes.push("unbound-access-casting-payment");
        const permission =
          instruction.operation === "cast-permission" ? ("cast" as const) : ("play" as const);
        const allowsLandPlay = permission === "play" && !access.every(explicitlyExcludesLand);
        const timingPermission: Mode["timingPermission"] =
          instruction.duration === "one-shot"
            ? ["spell", "activated", "triggered"].includes(ability.kind)
              ? "resolution-step"
              : "unresolved"
            : "normal-timing";
        result.push(
          resourceAccessModeSchema.parse({
            schemaVersion: "ResourceAccessMode@1",
            visibility: "internal",
            policyHash: hash(RESOURCE_ACCESS_PROJECTION_POLICY),
            oracleId: card.oracleId,
            faceIndex: face.faceIndex,
            definitionId: binding.definitionId,
            locator: pointer + "/instructions/" + ii,
            profileHash: card.profileHash,
            semanticKey: card.semanticKey,
            evidenceIds,
            permission,
            permissionStatement: instruction.statement,
            sourceZones,
            allowsLandPlay,
            selectorRefs: access.map((query) => pointer + "/queries/" + query.index),
            sourceLocators: producers.map((source) => pointer + "/instructions/" + source.index),
            selectionLocators: choices.map((choice) => pointer + "/instructions/" + choice.index),
            quantityRefs: [...quantityRefs].sort(),
            nominalCardsExiled,
            nominalAccessibleCards,
            cardinalityStatus,
            perPlayerMaximum,
            playerScope,
            castingPayment,
            timingPermission,
            paymentLocators: [
              ...new Set([
                ...(directFree ? [pointer + "/instructions/" + ii] : []),
                ...linkedPayment.map((payment) => pointer + "/instructions/" + payment.index),
              ]),
            ],
            duration: instruction.duration,
            functionScope: ability.functionScope ?? null,
            limit: ability.limit ?? null,
            deploymentCost: face.manaCost,
            costRefs: (ability.costs ?? []).map((_, index) => pointer + "/costs/" + index),
            conditionRefs: (ability.conditions ?? []).map(
              (_, index) => pointer + "/conditions/" + index,
            ),
            conditionStatements: (ability.conditions ?? []).map(statement).filter(Boolean),
            eventRefs: (ability.events ?? []).map((_, index) => pointer + "/events/" + index),
            runtimePrerequisites: [
              "available-source-cards",
              "additional-casting-costs",
              ...(timingPermission === "normal-timing"
                ? ["normal-timing"]
                : timingPermission === "resolution-step"
                  ? ["permission-resolution-step"]
                  : []),
              ...(castingPayment !== "without-mana-cost" ? ["casting-payment"] : []),
              ...(allowsLandPlay ? ["land-play-limit", "land-play-own-turn"] : []),
            ],
            reasonCodes: [...new Set(reasonCodes)].sort(),
          }),
        );
      }
    }
  }
  return result;
}

export const TOP_LIBRARY_ACCESS_PROJECTION_POLICY = Object.freeze({
  version: "TopLibraryAccessProjectionPolicy@1",
  binding: "exact-profile-face-ability-and-library-query",
  stream: "compatible-permissions-in-one-ability-share-the-top-object",
  continuity: "printed-static-permission-or-one-resolution-bound-look",
  payment: "query-and-printed-clause-bound",
  capacity: "continuous-is-not-a-fixed-number",
  landPlays: "ordinary-limit-retained",
  unknown: "explicit-not-free",
});

export const topLibraryAccessModeSchema = z
  .strictObject({
    schemaVersion: z.literal("TopLibraryAccessMode@1"),
    visibility: z.literal("internal"),
    policyHash: sha,
    modeId: sha,
    oracleId: text,
    faceIndex: natural,
    definitionId: text,
    locator: text,
    profileHash: sha,
    semanticKey: sha,
    instructionLocators: z.array(text).min(1),
    evidenceIds: z.array(text).min(1),
    lookLocators: z.array(text),
    accessPattern: z.enum(["continuous-top", "one-shot-top", "unresolved"]),
    maximumUsesPerResolution: natural.nullable(),
    status: z.enum(["bound", "requires-state"]),
    reasonCodes: z.array(text),
    deploymentCost: z.string().nullable(),
    functionScope: z.unknown(),
    limit: z.unknown(),
    costRefs: z.array(text),
    conditionRefs: z.array(text),
    eventRefs: z.array(text),
    runtimePrerequisites: z.array(text).min(1),
    permissions: z
      .array(
        z.strictObject({
          locator: text,
          statement: text,
          permission: z.enum(["cast", "play"]),
          selectorRefs: z.array(text).min(1),
          allowsLandPlay: z.boolean(),
          castingPayment: z.enum([
            "normal-cost",
            "without-mana-cost",
            "pay-life-equal-mana-value",
            "unresolved",
          ]),
          paymentLocators: z.array(text),
          paymentEvidenceIds: z.array(text),
          paymentQuantityRefs: z.array(text),
          timingPermission: z.enum(["normal-timing", "resolution-step", "unresolved"]),
          duration: text,
        }),
      )
      .min(1),
  })
  .superRefine((mode, context) => {
    const { modeId, ...body } = mode;
    if (
      (mode.accessPattern === "one-shot-top"
        ? mode.maximumUsesPerResolution !== 1
        : mode.maximumUsesPerResolution !== null) ||
      modeId !== hash(body) ||
      (mode.status === "bound") !== (mode.reasonCodes.length === 0) ||
      (mode.status === "bound" &&
        (mode.accessPattern === "unresolved" ||
          mode.permissions.some(
            (permission) =>
              permission.castingPayment === "unresolved" ||
              permission.timingPermission === "unresolved",
          ))) ||
      new Set(mode.instructionLocators).size !== mode.instructionLocators.length ||
      mode.permissions.some((permission) => !mode.instructionLocators.includes(permission.locator))
    )
      context.addIssue({
        code: "custom",
        message: "Top-library stream capacity, payment and bound instructions disagree",
      });
  });

/** Facts about accessing the current top object. Compatible land/spell clauses
 * share a single stream; no number of future accessible cards is invented. */
export function projectTopLibraryAccessModes(
  input: Input,
): z.infer<typeof topLibraryAccessModeSchema>[] {
  const result: z.infer<typeof topLibraryAccessModeSchema>[] = [];
  for (const card of input.intrinsicCapabilities.cards)
    for (const [ai, ability] of card.profile.abilities.entries()) {
      const pointer = "/abilities/" + ai,
        instructions = (ability.instructions ?? []).flatMap((value, index) => {
          const parsed = instructionSchema.safeParse(value);
          return parsed.success ? [{ ...parsed.data, index }] : [];
        });
      const queries = (ability.queries ?? []).flatMap((value, index) => {
        const parsed = querySchema.safeParse(value);
        return parsed.success ? [{ ...parsed.data, index }] : [];
      });
      const candidates = instructions.flatMap((instruction) => {
        if (!["cast-permission", "play-permission"].includes(instruction.operation)) return [];
        const library = queries.filter(
          (query) =>
            instruction.queryKeys.includes(query.queryKey) && zones(query).includes("library"),
        );
        if (
          !library.length ||
          library.some(
            (query) =>
              !/\btop card\b[^.]*\blibrary\b/i.test(query.qualifier ?? instruction.statement),
          )
        )
          return [];
        // Some historical ASTs reuse a library query after exiling that card.
        // Such a permission does not operate on the current top of the library.
        if (
          instructions.some(
            (previous) =>
              previous.index < instruction.index &&
              ["move-zone", "exile-linked"].includes(previous.operation) &&
              /\bexiles?\b/i.test(previous.statement) &&
              previous.queryKeys.some((key) => library.some((query) => query.queryKey === key)),
          )
        )
          return [];
        return [{ instruction, library }];
      });
      if (!candidates.length) continue;
      const fact = input.cardFacts.find((fact) => fact.oracleId === card.oracleId),
        face = fact?.faces.find((face) => face.faceIndex === ability.origin.faceIndex);
      const binding = card.abilities.find(
        (binding) => binding.pointer === pointer && binding.key === ability.abilityKey,
      );
      if (
        !face ||
        !binding ||
        hash(card.profile) !== card.profileHash ||
        binding.definitionId !==
          "intrinsic:" +
            hash({
              semanticKey: card.semanticKey,
              profileHash: card.profileHash,
              key: binding.key,
              pointer,
            })
      )
        throw new Error("Top-library source binding mismatch");
      const evidenceIds = ability.origin.lineIndexes.map((index) => {
        const line = face.abilityLines.find((line) => line.lineIndex === index);
        if (!line) throw new Error("Top-library source line binding mismatch");
        return line.evidence.evidenceId;
      });
      if (!evidenceIds.length) throw new Error("Top-library source lacks printed evidence");
      const reasons = new Set<string>(),
        looks = instructions.filter(
          (instruction) =>
            instruction.operation === "look-select" &&
            /\blook at (?:the )?top card\b/i.test(instruction.statement) &&
            candidates.some(
              (candidate) =>
                candidate.instruction.index > instruction.index &&
                candidate.library.some((query) => instruction.queryKeys.includes(query.queryKey)),
            ),
        );
      const printedOrigin = face.abilityLines
        .filter((line) => ability.origin.lineIndexes.includes(line.lineIndex))
        .map((line) => line.text)
        .join(" ");
      if (!/\btop (?:card\b[^.]*\blibrary|of your library)\b/i.test(printedOrigin))
        reasons.add("printed-top-library-evidence-unproven");
      const continuous =
        ability.kind === "static" &&
        candidates.every(
          (candidate) =>
            candidate.instruction.duration === "while-source-battlefield" &&
            /\b(?:play|cast)\b[^.]*\btop card|\b(?:play|cast)\b[^.]*\bfrom the top of\b/i.test(
              candidate.instruction.statement,
            ),
        );
      const oneShot =
        !continuous &&
        ["spell", "activated", "triggered"].includes(ability.kind) &&
        looks.length === 1 &&
        candidates.every((candidate) => candidate.instruction.duration === "one-shot");
      if (
        oneShot &&
        !looks.every((look) =>
          /^Look at (?:the )?top card of your library\.?$/i.test(look.statement.trim()),
        )
      )
        reasons.add("top-library-prelude-needs-selection-state");
      const accessPattern = continuous
        ? ("continuous-top" as const)
        : oneShot
          ? ("one-shot-top" as const)
          : ("unresolved" as const);
      if (accessPattern === "unresolved") reasons.add("top-library-action-window-unresolved");
      const permissions = candidates.map(({ instruction, library }) => {
        if (library.some((query) => query.perspective !== "you"))
          reasons.add("top-library-controller-needs-state");
        const selector = landExclusionSchema
          .array()
          .safeParse(library.map((query) => query.objects));
        const landOnly =
          selector.success &&
          selector.data.every((ast) =>
            ast.anyOf.every((branch) =>
              branch.allOf.some(
                (predicate) =>
                  predicate.kind === "card-type" &&
                  predicate.value === "Land" &&
                  predicate.operator === "is",
              ),
            ),
          );
        const linked = instructions.filter(
          (candidate) =>
            candidate.operation === "alternative-cost" &&
            candidate.queryKeys.some((key) => library.some((query) => query.queryKey === key)),
        );
        const free = linked.filter((candidate) =>
          /\bwithout paying\b[^.]*\bmana cost/i.test(candidate.statement),
        );
        const life = linked.filter((candidate) =>
          /\bpay life equal to (?:its|the spell.s) mana value\b[^.]*\brather than pay (?:its|the spell.s) mana cost/i.test(
            candidate.statement,
          ),
        );
        const lifeQuantities = (ability.quantities ?? []).flatMap((quantity, index) => {
          if (
            !quantity ||
            typeof quantity !== "object" ||
            !("kind" in quantity) ||
            quantity.kind !== "mana-value" ||
            !("quantityKey" in quantity) ||
            !("queryKey" in quantity)
          )
            return [];
          return life.some((payment) =>
            payment.quantityKeys.includes(String(quantity.quantityKey)),
          ) && library.some((query) => query.queryKey === quantity.queryKey)
            ? [pointer + "/quantities/" + index]
            : [];
        });
        const printedLife = face.abilityLines.filter((line) =>
          /\bpay life equal to (?:its|the spell.s) mana value\b[^.]*\brather than pay (?:its|the spell.s) mana cost/i.test(
            line.text,
          ),
        );
        const printedFree = face.abilityLines.filter(
          (line) =>
            ability.origin.lineIndexes.includes(line.lineIndex) &&
            /\bwithout paying\b[^.]*\bmana cost/i.test(line.text),
        );
        const directFree = /\bwithout paying\b[^.]*\bmana cost/i.test(instruction.statement);
        const hasAlternative = instructions.some(
          (candidate) => candidate.operation === "alternative-cost",
        );
        const castingPayment = landOnly
          ? ("normal-cost" as const)
          : (directFree || free.length === 1) && !life.length && printedFree.length
            ? ("without-mana-cost" as const)
            : life.length === 1 &&
                !free.length &&
                lifeQuantities.length === 1 &&
                printedLife.length === 1
              ? ("pay-life-equal-mana-value" as const)
              : hasAlternative || directFree
                ? ("unresolved" as const)
                : ("normal-cost" as const);
        if (castingPayment === "unresolved") reasons.add("top-library-casting-payment-unresolved");
        const timingPermission = continuous
          ? ("normal-timing" as const)
          : oneShot
            ? ("resolution-step" as const)
            : ("unresolved" as const);
        return {
          locator: pointer + "/instructions/" + instruction.index,
          statement: instruction.statement,
          permission:
            instruction.operation === "play-permission" ? ("play" as const) : ("cast" as const),
          selectorRefs: library.map((query) => pointer + "/queries/" + query.index),
          allowsLandPlay:
            instruction.operation === "play-permission" && !library.every(explicitlyExcludesLand),
          castingPayment,
          paymentLocators: (castingPayment === "without-mana-cost"
            ? directFree
              ? [instruction]
              : free
            : castingPayment === "pay-life-equal-mana-value"
              ? life
              : []
          ).map((payment) => pointer + "/instructions/" + payment.index),
          paymentEvidenceIds: (castingPayment === "pay-life-equal-mana-value"
            ? printedLife
            : castingPayment === "without-mana-cost"
              ? printedFree
              : []
          ).map((line) => line.evidence.evidenceId),
          paymentQuantityRefs: castingPayment === "pay-life-equal-mana-value" ? lifeQuantities : [],
          timingPermission,
          duration: instruction.duration,
        };
      });
      const instructionLocators = permissions.map((permission) => permission.locator);
      const body = {
        schemaVersion: "TopLibraryAccessMode@1" as const,
        visibility: "internal" as const,
        policyHash: hash(TOP_LIBRARY_ACCESS_PROJECTION_POLICY),
        oracleId: card.oracleId,
        faceIndex: ability.origin.faceIndex,
        definitionId: binding.definitionId,
        locator: instructionLocators[0],
        profileHash: card.profileHash,
        semanticKey: card.semanticKey,
        instructionLocators,
        evidenceIds: [
          ...new Set([
            ...evidenceIds,
            ...permissions.flatMap((permission) => permission.paymentEvidenceIds),
          ]),
        ],
        lookLocators: looks.map((look) => pointer + "/instructions/" + look.index),
        accessPattern,
        maximumUsesPerResolution: oneShot ? 1 : null,
        status: reasons.size ? ("requires-state" as const) : ("bound" as const),
        reasonCodes: [...reasons].sort(),
        deploymentCost: face.manaCost,
        functionScope: ability.functionScope ?? null,
        limit: ability.limit ?? null,
        costRefs: (ability.costs ?? []).map((_, index) => pointer + "/costs/" + index),
        conditionRefs: (ability.conditions ?? []).map(
          (_, index) => pointer + "/conditions/" + index,
        ),
        eventRefs: (ability.events ?? []).map((_, index) => pointer + "/events/" + index),
        permissions,
        runtimePrerequisites: [
          "source-access-and-payment",
          "top-card-may-block-further-access",
          "physical-card-consumed-once",
          ...(permissions.some((permission) => permission.allowsLandPlay)
            ? ["normal-land-play-limit", "land-play-own-turn"]
            : []),
          ...(continuous
            ? ["source-remains-on-battlefield", "normal-spell-timing"]
            : ["declared-event-or-activation", "one-resolution-only"]),
        ],
      };
      result.push(topLibraryAccessModeSchema.parse({ ...body, modeId: hash(body) }));
    }
  return result;
}
