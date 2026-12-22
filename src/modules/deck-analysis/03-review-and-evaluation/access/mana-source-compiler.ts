import { z } from "zod";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import {
  resolveAndVerifyPinnedRules,
  type PinnedRulesReference,
  type CompactArtifactReader,
} from "@/modules/data-foundation/semantics/compact-rules-reference";
import type { BasicSourceBindingInput } from "../../01-basic-analysis/source-binding";
import type { AccessWindowState } from "./access-window";
import { validateWindowCostExpressions } from "../kernel/plan-window-state";

export const MANA_POOL_COLORS = ["W", "U", "B", "R", "G", "C"] as const;
export type ManaPoolColor = (typeof MANA_POOL_COLORS)[number];
export type ManaPool = Record<ManaPoolColor, number>;
export const zeroManaPool = (): ManaPool => ({ W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 });

const natural = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const poolSchema = z
  .object({ W: natural, U: natural, B: natural, R: natural, G: natural, C: natural })
  .strict();
const productionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("fixed"), mana: poolSchema }).strict(),
  z.object({ kind: z.literal("choose-color"), amount: z.string().min(1) }).strict(),
  z.object({ kind: z.literal("commander-colors"), amount: z.string().min(1) }).strict(),
]);
const productionSchemaV2 = z.union([
  productionSchema,
  z.object({ kind: z.literal("choose-one"), options: z.array(poolSchema).min(2).max(5) }).strict(),
]);

export const manaWindowPermanentSchema = z
  .object({
    faceIndex: natural,
    enteredTurn: natural,
    controllerSinceTurn: natural,
    tapped: z.boolean(),
  })
  .strict();

export type ManaWindowState = AccessWindowState & {
  turn: number;
  landsPlayedThisTurn: number;
  permanents: Record<string, z.infer<typeof manaWindowPermanentSchema>>;
  drawRule: "multiplayer" | "duel-starting-player";
};

export type ManaSourcePolicyVersion =
  "BoundManaSourcePolicy@1" | "BoundManaSourcePolicy@2" | "BoundManaSourcePolicy@3";

type RawAbility = {
  kind: string;
  abilityKey: string;
  ruleNumbers?: string[];
  origin: { faceIndex: number; lineIndexes: number[] };
  functionScope: { kind: string; zones?: string[] };
  conditions?: unknown[];
  costs?: Array<{
    kind: string;
    generic?: number;
    pips?: ManaPool;
    queryKey?: string;
    count?: number;
  }>;
  activationTiming?: string;
  resolution?: string;
  limit?: { kind: string };
  queries?: Array<{
    queryKey: string;
    kind: string;
    selection?: string;
    perspective?: string;
    relation?: string;
    location?: { kind: string; zone?: string };
    objects?: { anyOf: Array<{ allOf: Array<{ kind: string; value?: string }> }> };
  }>;
  quantities?: Array<{ quantityKey: string; kind: string; value?: number }>;
  instructions: Array<{
    operation?: string;
    kind?: string;
    player?: string;
    keyword?: string;
    statement?: string;
    queryKeys?: string[];
    production?: { kind: string; mana?: ManaPool; amount?: string };
  }>;
};

export type BoundManaSourceMode = {
  modeId: string;
  definitionId: string | null;
  evidenceIds: string[];
  ruleNumbers: string[];
  factRefs: Array<{ field: "typeLine"; value: string; factHash: string }>;
  costStrings: string[];
  tap: boolean;
  sacrifice: boolean;
  production: ManaPool[];
};

export type BoundManaSourceProgram = {
  schemaVersion:
    "BoundManaSourceProgram@1" | "BoundManaSourceProgram@2" | "BoundManaSourceProgram@3";
  oracleId: string;
  faceIndex: number;
  profileHash: string;
  semanticKey: string;
  sourceKind: "land" | "permanent" | "ritual";
  deploymentCost: string | null;
  entersTapped: boolean;
  creature: boolean;
  haste: boolean;
  instant: boolean;
  rules: {
    version: string;
    sourceSha256: string;
    selectedRulesHash: string;
    ruleNumbers: readonly string[];
  };
  modes: BoundManaSourceMode[];
  excludedAlternatives: Array<{ definitionId: string; reason: string }>;
};

class UnsupportedMana extends Error {}

export const MANA_WINDOW_REQUIRED_RULES = [
  "103.8a",
  "103.8c",
  "106.4",
  "302.6",
  "305.2",
  "305.2a",
  "305.2b",
  "305.6",
  "502.3",
  "514.1",
  "702.10c",
] as const;

export const MANA_WINDOW_V3_EXTRA_RULES = [
  "105.1",
  "106.1b",
  "118.9",
  "118.9d",
  "601.2f",
  "609.4b",
] as const;

export function createBoundManaCompiler(options: {
  basic: BasicSourceBindingInput;
  reference: PinnedRulesReference;
  reader: CompactArtifactReader;
  sourcePolicy?: ManaSourcePolicyVersion;
  extraRequiredRules?: readonly string[];
}) {
  const sourcePolicy = z
    .enum(["BoundManaSourcePolicy@1", "BoundManaSourcePolicy@2", "BoundManaSourcePolicy@3"])
    .parse(options.sourcePolicy ?? "BoundManaSourcePolicy@1");
  const basic = structuredClone(options.basic);
  const resolved = resolveAndVerifyPinnedRules(options.reference, options.reader);
  const selectedRequiredRules = [
    ...(sourcePolicy === "BoundManaSourcePolicy@3"
      ? [...MANA_WINDOW_REQUIRED_RULES, ...MANA_WINDOW_V3_EXTRA_RULES]
      : [...MANA_WINDOW_REQUIRED_RULES]),
    ...(options.extraRequiredRules ?? []),
  ];
  for (const rule of selectedRequiredRules) {
    if (!resolved.allowedRuleSet.has(rule)) {
      throw new Error("Mana rule basis is incomplete: " + rule);
    }
  }
  const rules = Object.freeze({
    version: resolved.reference.version,
    sourceSha256: resolved.reference.sourceSha256,
    selectedRulesHash: resolved.reference.selectedRulesHash,
    ruleNumbers: Object.freeze([...selectedRequiredRules]),
  });
  const facts = new Map(basic.cardFacts.map((fact) => [fact.oracleId, fact]));
  if (
    facts.size !== basic.cardFacts.length ||
    new Set(basic.intrinsicCapabilities.cards.map((card) => card.oracleId)).size !==
      basic.intrinsicCapabilities.cards.length
  ) {
    throw new Error("Duplicate mana source fact or capability identity");
  }

  const compiled = new Map<string, ReturnType<typeof compileUncached>>();

  function compileUncached(ref: { oracleId: string; faceIndex: number }) {
    const fact = facts.get(ref.oracleId);
    const card = basic.intrinsicCapabilities.cards.find((item) => item.oracleId === ref.oracleId);
    const face = fact?.faces.find((item) => item.faceIndex === ref.faceIndex);
    if (
      !fact ||
      !card ||
      !face ||
      card.profile.oracleId !== fact.oracleId ||
      hash(card.profile) !== card.profileHash
    ) {
      throw new Error("Invalid mana source binding");
    }
    const sourceKind = face.cardTypes.includes("Land")
      ? "land"
      : face.cardTypes.some((type) => type === "Instant" || type === "Sorcery")
        ? "ritual"
        : "permanent";
    const modes: BoundManaSourceMode[] = [];
    const excludedAlternatives: BoundManaSourceProgram["excludedAlternatives"] = [];
    const program: BoundManaSourceProgram = {
      schemaVersion:
        sourcePolicy === "BoundManaSourcePolicy@1"
          ? "BoundManaSourceProgram@1"
          : sourcePolicy === "BoundManaSourcePolicy@2"
            ? "BoundManaSourceProgram@2"
            : "BoundManaSourceProgram@3",
      oracleId: fact.oracleId,
      faceIndex: face.faceIndex,
      profileHash: card.profileHash,
      semanticKey: card.semanticKey,
      sourceKind,
      deploymentCost: sourceKind === "land" ? null : face.manaCost,
      entersTapped: false,
      creature: face.cardTypes.includes("Creature"),
      haste: false,
      instant: face.cardTypes.includes("Instant"),
      rules,
      modes,
      excludedAlternatives,
    };
    const coveredLines = new Set<number>();
    try {
      if (face.faceIndex !== 0 && fact.layout !== "modal_dfc") {
        throw new UnsupportedMana(
          "The selected back face has no established direct casting or land-play permission",
        );
      }
      if (
        sourceKind !== "land" &&
        (!face.manaCost || !validateWindowCostExpressions([face.manaCost]).supported)
      ) {
        throw new UnsupportedMana("Printed deployment payment is absent or unsupported");
      }
      const basicTypes: Record<string, ManaPoolColor> = {
        Plains: "W",
        Island: "U",
        Swamp: "B",
        Mountain: "R",
        Forest: "G",
      };
      if (sourceKind === "land") {
        for (const type of face.subtypes) {
          if (basicTypes[type]) {
            const production = { ...zeroManaPool(), [basicTypes[type]]: 1 };
            const mode = {
              definitionId: null,
              evidenceIds: [] as string[],
              ruleNumbers: ["305.6"],
              factRefs: [
                { field: "typeLine" as const, value: face.typeLine, factHash: hash(fact) },
              ],
              costStrings: [],
              tap: true,
              sacrifice: false,
              production: [production],
            };
            modes.push({
              ...mode,
              modeId:
                "mana-rule:" +
                hash({ oracleId: fact.oracleId, faceIndex: face.faceIndex, type, rules }),
            });
          }
        }
      }
      for (let index = 0; index < card.profile.abilities.length; index++) {
        const ability = card.profile.abilities[index] as unknown as RawAbility;
        if (ability.origin.faceIndex !== face.faceIndex) continue;
        const pointer = "/abilities/" + index;
        const binding = card.abilities.find((item) => item.pointer === pointer);
        if (
          !binding ||
          binding.key !== ability.abilityKey ||
          binding.definitionId !==
            "intrinsic:" +
              hash({
                semanticKey: card.semanticKey,
                profileHash: card.profileHash,
                key: binding.key,
                pointer,
              })
        ) {
          throw new Error("Invalid mana ability binding");
        }
        const evidenceIds = ability.origin.lineIndexes.map((lineIndex) => {
          const line = face.abilityLines.find((item) => item.lineIndex === lineIndex);
          if (!line) throw new Error("Missing mana source evidence binding");
          coveredLines.add(lineIndex);
          return line.evidence.evidenceId;
        });
        if (!evidenceIds.length) throw new Error("Missing mana ability evidence binding");
        const operations = ability.instructions.map(
          (instruction) => instruction.operation ?? instruction.kind,
        );
        if (
          ability.functionScope.kind === "zones" &&
          ability.functionScope.zones?.every((zone) => zone !== "battlefield" && zone !== "stack")
        ) {
          excludedAlternatives.push({
            definitionId: binding.definitionId,
            reason: "Outside selected battlefield or hand-cast mode",
          });
          continue;
        }
        if (
          ability.kind === "static" &&
          operations.every((operation) => operation === "reminder-text") &&
          modes.length
        ) {
          continue;
        }
        if (
          ability.kind === "static" &&
          operations.every((operation) => operation === "keyword") &&
          !ability.conditions?.length &&
          ability.instructions.every((instruction) =>
            ["flying", "haste"].includes(instruction.keyword ?? ""),
          )
        ) {
          if (ability.instructions.some((instruction) => instruction.keyword === "haste")) {
            program.haste = true;
          }
          continue;
        }
        if (
          ability.kind === "static" &&
          operations.length === 1 &&
          operations[0] === "enter-tapped" &&
          ability.origin.lineIndexes.length === 1 &&
          ["This land", "This artifact", "This creature", "This permanent", face.name].some(
            (subject) =>
              [subject + " enters tapped.", subject + " enters the battlefield tapped."].includes(
                face.abilityLines
                  .find((line) => line.lineIndex === ability.origin.lineIndexes[0])!
                  .text.trim(),
              ),
          )
        ) {
          program.entersTapped = true;
          continue;
        }
        if (ability.conditions?.length || operations.length !== 1 || operations[0] !== "add-mana") {
          throw new UnsupportedMana(
            "Additional entry, restriction, trigger or lifecycle operation needs a state transition",
          );
        }
        if (
          sourcePolicy === "BoundManaSourcePolicy@3" &&
          sourceKind === "ritual" &&
          ability.costs?.length
        ) {
          throw new UnsupportedMana(
            "Additional ritual casting obligations require a complete cost program",
          );
        }
        if (sourceKind === "ritual" ? ability.kind !== "spell" : ability.kind !== "activated") {
          throw new UnsupportedMana(
            "The mana instruction does not belong to the selected source mode",
          );
        }
        if (
          sourceKind !== "ritual" &&
          (ability.activationTiming !== "mana-ability-windows" ||
            ability.resolution !== "mana-ability" ||
            ability.limit?.kind !== "none-stated" ||
            ability.functionScope.kind !== "zones" ||
            ability.functionScope.zones?.length !== 1 ||
            ability.functionScope.zones[0] !== "battlefield")
        ) {
          throw new UnsupportedMana("Mana activation timing, scope or limit needs state");
        }
        const rawLine = face.abilityLines
          .find((line) => line.lineIndex === ability.origin.lineIndexes[0])!
          .text.trim();
        const printedLine =
          sourceKind === "land" && rawLine.startsWith("(") && rawLine.endsWith(")")
            ? rawLine.slice(1, -1)
            : rawLine;
        const printedEffect =
          sourceKind === "ritual"
            ? printedLine
            : printedLine.slice(printedLine.indexOf(":") + 1).trim();
        const intrinsicColors = [
          ...new Set(face.subtypes.map((type) => basicTypes[type]).filter(Boolean)),
        ].sort();
        const alternativeMatch = /^\{T\}: Add (\{[WUBRG]\}(?: or \{[WUBRG]\})+)\.$/.exec(
          printedLine,
        );
        const printedColors = alternativeMatch
          ? [...alternativeMatch[1].matchAll(/\{([WUBRG])\}/g)].map((match) => match[1]).sort()
          : [];
        const singleton = (
          sourcePolicy !== "BoundManaSourcePolicy@1" ? productionSchemaV2 : productionSchema
        ).safeParse(ability.instructions[0].production);
        const fixedIntrinsicMana =
          singleton.success && singleton.data.kind === "fixed" ? singleton.data.mana : null;
        const isIntrinsicPool = (pool: ManaPool) =>
          MANA_POOL_COLORS.reduce((sum, color) => sum + pool[color], 0) === 1 &&
          intrinsicColors.some((color) => pool[color] === 1);
        const intrinsicProduction =
          fixedIntrinsicMana !== null
            ? isIntrinsicPool(fixedIntrinsicMana)
            : singleton.success &&
              singleton.data.kind === "choose-one" &&
              singleton.data.options.length === intrinsicColors.length &&
              singleton.data.options.every(isIntrinsicPool) &&
              new Set(singleton.data.options.map((pool) => hash(pool))).size ===
                intrinsicColors.length;
        const intrinsicAlternative =
          sourcePolicy !== "BoundManaSourcePolicy@1" &&
          sourceKind === "land" &&
          rawLine.startsWith("(") &&
          rawLine.endsWith(")") &&
          ability.ruleNumbers?.includes("305.6") &&
          intrinsicColors.length > 1 &&
          hash(printedColors) === hash(intrinsicColors) &&
          ability.costs?.length === 1 &&
          ability.costs[0].kind === "tap-source" &&
          intrinsicProduction;
        if (
          ability.origin.lineIndexes.length !== 1 ||
          (!intrinsicAlternative &&
            !/^Add (?:(?:\{[WUBRGC]\})+|one mana of any color(?: in your commander's color identity)?)\.$/.test(
              printedEffect,
            ))
        ) {
          throw new UnsupportedMana(
            "Printed mana instruction includes an unmodeled choice, restriction or additional effect",
          );
        }
        const instruction = ability.instructions[0];
        if (instruction.player && instruction.player !== "you") {
          throw new UnsupportedMana("Mana beneficiary is unsupported");
        }
        for (const key of instruction.queryKeys ?? []) {
          const query = ability.queries?.find((item) => item.queryKey === key);
          if (
            !query ||
            query.kind !== "players" ||
            !("players" in query) ||
            query.players !== "you"
          ) {
            throw new UnsupportedMana("Mana beneficiary or target query needs state");
          }
        }
        const parsedProduction = (
          sourcePolicy !== "BoundManaSourcePolicy@1" ? productionSchemaV2 : productionSchema
        ).safeParse(instruction.production);
        if (!parsedProduction.success) {
          throw new UnsupportedMana(
            "Unknown production fields or mana restrictions need a transition",
          );
        }
        const production = parsedProduction.data;
        const choices: ManaPool[] = [];
        if (production?.kind === "fixed") {
          if (
            !production.mana ||
            Object.keys(production.mana).some(
              (color) => !MANA_POOL_COLORS.includes(color as ManaPoolColor),
            ) ||
            MANA_POOL_COLORS.some(
              (color) =>
                !Number.isSafeInteger(production.mana![color]) || production.mana![color] < 0,
            )
          ) {
            throw new UnsupportedMana("Malformed fixed mana production");
          }
          choices.push({ ...production.mana });
        } else if (
          production &&
          (production.kind === "choose-color" || production.kind === "commander-colors")
        ) {
          const quantity = ability.quantities?.find(
            (item) => item.quantityKey === production.amount,
          );
          if (
            !quantity ||
            quantity.kind !== "constant" ||
            !Number.isSafeInteger(quantity.value) ||
            quantity.value! < 0
          ) {
            throw new UnsupportedMana("Variable mana amount needs state");
          }
          const available =
            production.kind === "choose-color"
              ? MANA_POOL_COLORS.slice(0, 5)
              : MANA_POOL_COLORS.slice(0, 5).filter((color) =>
                  basic.cardFacts.some(
                    (item) => item.zone === "command" && item.colorIdentity.includes(color),
                  ),
                );
          for (const color of available) {
            choices.push({ ...zeroManaPool(), [color]: quantity.value! });
          }
          if (!choices.length) choices.push(zeroManaPool());
        } else if (production.kind === "choose-one" && intrinsicAlternative) {
          choices.push(...production.options.map((pool) => ({ ...pool })));
        } else {
          throw new UnsupportedMana("Mana production alternatives or restrictions are unsupported");
        }
        const mode: Omit<BoundManaSourceMode, "modeId"> = {
          definitionId: binding.definitionId,
          evidenceIds,
          ruleNumbers: [],
          factRefs: [],
          costStrings: [],
          tap: false,
          sacrifice: false,
          production: choices,
        };
        for (const cost of ability.costs ?? []) {
          if (cost.kind === "tap-source" && !mode.tap) mode.tap = true;
          else if (cost.kind === "sacrifice" && !mode.sacrifice && cost.count === 1) {
            const query = ability.queries?.find((item) => item.queryKey === cost.queryKey);
            if (
              !query ||
              query.kind !== "objects" ||
              query.selection !== "source" ||
              query.perspective !== "you" ||
              query.relation !== "controlled-by" ||
              query.location?.kind !== "zone" ||
              query.location.zone !== "battlefield" ||
              !query.objects?.anyOf.length ||
              query.objects.anyOf.some(
                (branch) =>
                  !branch.allOf.some(
                    (predicate) =>
                      predicate.kind === "source-relation" && predicate.value === "source",
                  ),
              )
            ) {
              throw new UnsupportedMana(
                "Sacrifice payment is not bound to the physical mana source",
              );
            }
            mode.sacrifice = true;
          } else if (
            cost.kind === "mana" &&
            Number.isSafeInteger(cost.generic) &&
            cost.generic! >= 0 &&
            cost.pips &&
            MANA_POOL_COLORS.every(
              (color) => Number.isSafeInteger(cost.pips![color]) && cost.pips![color] >= 0,
            )
          ) {
            const expression =
              (cost.generic ? "{" + cost.generic + "}" : "") +
              MANA_POOL_COLORS.map((color) => {
                if (cost.pips![color] > 1024) {
                  throw new Error("Mana program symbol budget exceeded");
                }
                return ("{" + color + "}").repeat(cost.pips![color]);
              }).join("");
            mode.costStrings.push(expression || "{0}");
          } else {
            throw new UnsupportedMana("Activation payment needs an additional transition");
          }
        }
        if (sourceKind !== "ritual" && !mode.tap && !mode.sacrifice) {
          throw new UnsupportedMana("Non-consuming mana activation needs a finite loop model");
        }
        if (
          sourceKind === "land" &&
          mode.tap &&
          !mode.sacrifice &&
          !mode.costStrings.length &&
          (modes.some((existing) => hash(existing.production) === hash(mode.production)) ||
            (sourcePolicy !== "BoundManaSourcePolicy@1" &&
              choices.every((choice) =>
                modes.some(
                  (existing) =>
                    existing.tap &&
                    !existing.sacrifice &&
                    !existing.costStrings.length &&
                    existing.production.length === 1 &&
                    hash(existing.production[0]) === hash(choice),
                ),
              )))
        ) {
          continue;
        }
        modes.push({
          ...mode,
          modeId:
            "mana:" +
            hash({
              oracleId: fact.oracleId,
              faceIndex: face.faceIndex,
              profileHash: card.profileHash,
              mode,
              rules,
            }),
        });
      }
      if (face.abilityLines.some((line) => !coveredLines.has(line.lineIndex))) {
        throw new UnsupportedMana("A printed source clause has no bound transition or alternative");
      }
      if (!modes.length || (sourceKind === "ritual" && modes.length !== 1)) {
        throw new UnsupportedMana("No unique usable mana program is established");
      }
      return { supported: true as const, program };
    } catch (error) {
      if (error instanceof UnsupportedMana) {
        return { supported: false as const, reason: error.message };
      }
      throw error;
    }
  }

  function compile(ref: { oracleId: string; faceIndex: number }) {
    const key = hash(ref);
    if (!compiled.has(key)) compiled.set(key, compileUncached(ref));
    return structuredClone(compiled.get(key)!);
  }

  return { basic, facts, rules, sourcePolicy, compile };
}
