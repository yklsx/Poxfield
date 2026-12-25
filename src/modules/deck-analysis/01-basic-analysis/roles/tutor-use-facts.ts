import type { BasicAnalysisHandoffV7 } from "../basic-v2";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import type {
  ForgeCardIR,
  ForgeCostItem,
  ForgeLoweredAbility,
  ForgeLoweredOperation,
} from "@/modules/data-foundation/forge-compiler/contracts";
import { computeManaCostMv } from "../mana-v2";
type Input = Pick<BasicAnalysisHandoffV7, "cardFacts" | "intrinsicCapabilities">;
type Binding = { definitionId: string; locator: string; evidenceIds: string[]; statement: string };
export type TutorUseFacts = {
  schemaVersion: "TutorUseFacts@1";
  useId: string;
  oracleId: string;
  faceIndex: number;
  definitionId: string;
  locator: string;
  profileHash: string;
  inputHash: string;
  evidenceIds: string[];
  sourceZones: unknown;
  searchZones: string[];
  targets: Array<{ queryPointer: string; qualifier: string | null; query: unknown }>;
  destination: "hand" | "library-top" | "battlefield" | "graveyard" | null;
  destinationBindings: Binding[];
  castingCost: string | null;
  castingMana: number | null;
  castingManaStatus: "fixed" | "variable" | "symbolic" | "unquantified";
  activationMana: number | null;
  activationManaStatus: "fixed" | "symbolic" | "unquantified";
  activationPayments: Array<{ kind: string; locator: string; queryBinding: unknown; raw: unknown }>;
  additionalCastingPayments: Binding[];
  resolutionObligations: Array<Binding & { operation: string }>;
  timing: string;
  events: unknown;
  conditions: unknown;
  limit: unknown;
  reasonCodes: string[];
  scope: "source-rules-not-availability-or-score";
};
type Query = {
  queryKey: string;
  kind: string;
  location?: { kind: string; zone?: string; zones?: string[] };
  qualifier?: string | null;
};
type Instruction = {
  operation: string;
  statement: string;
  queryKeys: string[];
  quantityKeys: string[];
};
type Ability = {
  abilityKey: string;
  kind: string;
  origin: { faceIndex: number; lineIndexes: number[] };
  functionScope: unknown;
  queries: Query[];
  instructions: Instruction[];
  costs?: Array<{
    kind: string;
    queryKey?: string;
    generic?: number;
    pips?: Record<string, number>;
  }>;
  activationTiming?: string;
  conditions?: unknown;
  events?: unknown;
  limit?: unknown;
};
const zones = (q: Query) =>
  q.location?.kind === "zone"
    ? [q.location.zone!]
    : q.location?.kind === "zones"
      ? (q.location.zones ?? [])
      : [];
/** Extract source-bound requirements only. No effectiveness coefficients,
 * target availability, payment choice or repeated-use success is inferred. */
export function projectTutorUseFacts(input: Input): TutorUseFacts[] {
  const result: TutorUseFacts[] = [],
    inputHash = hash(input);
  for (const card of input.intrinsicCapabilities.cards) {
    const fact = input.cardFacts.find((f) => f.oracleId === card.oracleId);
    if (!fact) throw Error("Tutor fact source missing");
    function binding(ability: Ability, ai: number, ii: number): Binding {
      const b = card.abilities.find(
          (b) => b.pointer === "/abilities/" + ai && b.key === ability.abilityKey,
        ),
        face = fact!.faces.find((f) => f.faceIndex === ability.origin.faceIndex);
      if (
        !b ||
        !face ||
        hash(card.profile) !== card.profileHash ||
        b.definitionId !==
          "intrinsic:" +
            hash({
              semanticKey: card.semanticKey,
              profileHash: card.profileHash,
              key: b.key,
              pointer: b.pointer,
            })
      )
        throw Error("Tutor profile/definition binding mismatch");
      const evidenceIds = ability.origin.lineIndexes.map((i) => {
        const line = face.abilityLines.find((l) => l.lineIndex === i);
        if (
          !line ||
          line.evidence.sourceId !== fact!.oracleId ||
          line.evidence.excerpt !== line.text
        )
          throw Error("Tutor source evidence detached");
        return line.evidence.evidenceId;
      });
      if (!evidenceIds.length) throw Error("Tutor source evidence missing");
      return {
        definitionId: b.definitionId,
        locator: "/abilities/" + ai + "/instructions/" + ii,
        evidenceIds,
        statement: ability.instructions[ii].statement,
      };
    }
    for (const [ai, raw] of card.profile.abilities.entries()) {
      const a = raw as unknown as Ability;
      if (!Array.isArray(a.instructions)) continue;
      for (const [ii, instruction] of a.instructions.entries()) {
        if (instruction.operation !== "search") continue;
        const proof = binding(a, ai, ii),
          face = fact.faces.find((f) => f.faceIndex === a.origin.faceIndex)!,
          reasonCodes: string[] = [];
        const targets = a.queries.flatMap((q, qi) =>
            instruction.queryKeys.includes(q.queryKey) &&
            q.kind === "objects" &&
            zones(q).some((z) => ["library", "graveyard"].includes(z))
              ? [
                  {
                    queryPointer: "/abilities/" + ai + "/queries/" + qi,
                    qualifier: q.qualifier ?? null,
                    query: q,
                  },
                ]
              : [],
          ),
          keys = new Set(targets.map((t) => t.query.queryKey));
        if (!targets.length) reasonCodes.push("unbound-search-target");
        const moves = a.instructions.flatMap((item, ji) =>
            ji > ii && item.operation === "move-zone" && item.queryKeys.some((k) => keys.has(k))
              ? [{ ...binding(a, ai, ji), item }]
              : [],
          ),
          destinationBindings: Binding[] = moves.map(({ item: _item, ...b }) => b);
        const found = moves.map(({ item }) =>
          /\b(?:on|to) (?:the )?top\b/i.test(item.statement)
            ? "library-top"
            : /\b(?:onto|to) the battlefield\b/i.test(item.statement)
              ? "battlefield"
              : /\b(?:into|to) (?:your|its owner's) hand\b/i.test(item.statement)
                ? "hand"
                : /\b(?:into|to) (?:your|its owner's) graveyard\b/i.test(item.statement)
                  ? "graveyard"
                  : null,
        );
        const choices = [...new Set(found)],
          destination =
            choices.length === 1 && choices[0] !== null
              ? (choices[0] as TutorUseFacts["destination"])
              : null;
        if (destination === null)
          reasonCodes.push(
            moves.length ? "ambiguous-search-destination" : "unbound-search-destination",
          );
        const activationPayments = (a.kind === "activated" ? (a.costs ?? []) : []).map(
          (cost, ci) => {
            const query = cost.queryKey
              ? a.queries.find((q) => q.queryKey === cost.queryKey)
              : null;
            if (cost.queryKey && !query) throw Error("Tutor payment query binding missing");
            return {
              kind: cost.kind,
              locator: "/abilities/" + ai + "/costs/" + ci,
              queryBinding: query
                ? { pointer: "/abilities/" + ai + "/queries/" + a.queries.indexOf(query), query }
                : null,
              raw: cost,
            };
          },
        );
        let activationMana: number | null = 0,
          activationManaStatus: TutorUseFacts["activationManaStatus"] = "fixed";
        for (const { raw: cost } of activationPayments) {
          if (
            cost.kind === "mana" &&
            Number.isSafeInteger(cost.generic) &&
            cost.generic! >= 0 &&
            cost.pips &&
            Object.values(cost.pips).every((n) => Number.isSafeInteger(n) && n >= 0)
          )
            activationMana! += cost.generic! + Object.values(cost.pips).reduce((n, p) => n + p, 0);
          else if (["hybrid-mana", "variable-mana"].includes(cost.kind)) {
            activationManaStatus = "symbolic";
          } else if (
            ![
              "tap-source",
              "sacrifice-source",
              "discard",
              "sacrifice",
              "exile",
              "pay-life",
              "remove-counters",
              "loyalty",
            ].includes(cost.kind)
          )
            activationManaStatus = "unquantified";
        }
        if (activationManaStatus !== "fixed") activationMana = null;
        const castingManaStatus: TutorUseFacts["castingManaStatus"] = face.hasVariableMana
            ? "variable"
            : /\{[^}]*\/[^}]*\}/.test(face.manaCost ?? String())
              ? "symbolic"
              : face.cardTypes.includes("Land") || face.manaCost
                ? "fixed"
                : "unquantified",
          castingMana =
            castingManaStatus === "fixed"
              ? face.cardTypes.includes("Land")
                ? 0
                : computeManaCostMv(face.manaCost)
              : null;
        const additionalCastingPayments: Binding[] = [];
        for (const [bi, other] of card.profile.abilities.entries()) {
          const b = other as unknown as Ability;
          if (b.origin.faceIndex !== a.origin.faceIndex || !Array.isArray(b.instructions)) continue;
          for (const [ji, item] of b.instructions.entries())
            if (item.operation === "additional-cost")
              additionalCastingPayments.push(binding(b, bi, ji));
        }
        const resolutionObligations = a.instructions.flatMap((item, ji) =>
          ["lose-life", "discard", "sacrifice", "pay-life"].includes(item.operation)
            ? [{ ...binding(a, ai, ji), operation: item.operation }]
            : [],
        );
        const body: Omit<TutorUseFacts, "useId"> = {
          schemaVersion: "TutorUseFacts@1",
          oracleId: card.oracleId,
          faceIndex: a.origin.faceIndex,
          definitionId: proof.definitionId,
          locator: proof.locator,
          profileHash: card.profileHash,
          inputHash,
          evidenceIds: proof.evidenceIds,
          sourceZones: a.functionScope,
          searchZones: [...new Set(targets.flatMap((t) => zones(t.query)))].sort(),
          targets,
          destination,
          destinationBindings,
          castingCost: face.manaCost,
          castingMana,
          castingManaStatus,
          activationMana,
          activationManaStatus,
          activationPayments,
          additionalCastingPayments,
          resolutionObligations,
          timing:
            a.kind === "activated"
              ? (a.activationTiming ?? "unquantified")
              : a.kind === "spell"
                ? face.cardTypes.includes("Instant")
                  ? "priority"
                  : "sorcery"
                : "triggered",
          events: a.events ?? null,
          conditions: a.conditions ?? null,
          limit: a.limit ?? null,
          reasonCodes,
          scope: "source-rules-not-availability-or-score",
        };
        result.push({ ...body, useId: "tutor-use-facts:" + hash(body) });
      }
    }
  }
  return result;
}

export type ForgeTutorCostAndTimingFact = {
  oracleId: string;
  faceIndex: number;
  abilityId: string;
  kind: ForgeLoweredAbility["kind"];
  timing: "priority" | "sorcery" | "triggered";
  entersTapped: boolean;
  activationManaValue: number | null;
  activationManaStatus: "fixed" | "symbolic" | "unquantified";
  tapsSelf: boolean;
  sacrificesSelf: boolean;
  oncePerTurn: boolean;
  destination: "hand" | "library-top" | "battlefield" | "graveyard" | null;
  nonManaCostKinds: string[];
  costItems: ForgeCostItem[];
};

function flattenForgeOps(ops: readonly ForgeLoweredOperation[]): ForgeLoweredOperation[] {
  const out: ForgeLoweredOperation[] = [];
  for (const op of ops) {
    out.push(op);
    if (op.subOps && op.subOps.length > 0) out.push(...flattenForgeOps(op.subOps));
  }
  return out;
}

function mapForgeDestination(
  zone: string | undefined,
  statement: string,
): ForgeTutorCostAndTimingFact["destination"] {
  if (zone === "hand") return "hand";
  if (zone === "battlefield") return "battlefield";
  if (zone === "graveyard") return "graveyard";
  if (zone === "library") return "library-top";
  if (/\b(?:on|to) (?:the )?top\b/i.test(statement)) return "library-top";
  if (/\b(?:onto|to) the battlefield\b/i.test(statement)) return "battlefield";
  if (/\b(?:into|to) (?:your|its owner['’]s) hand\b/i.test(statement)) return "hand";
  if (/\b(?:into|to) (?:your|its owner['’]s) graveyard\b/i.test(statement)) return "graveyard";
  return null;
}

/**
 * Native ForgeCardIR@1 helper for Module 3 `access/` tutor cost, timing, and ETB-tapped facts.
 * Extracts structured `ForgeParsedCost`, sorcery-speed restriction, enters-tapped replacement,
 * and search destination directly without relying on legacy `@12` text regexes.
 */
export function extractForgeTutorCostAndTiming(ir: ForgeCardIR): ForgeTutorCostAndTimingFact[] {
  const facts: ForgeTutorCostAndTimingFact[] = [];
  for (const face of ir.faces) {
    const entersTapped = face.abilities.some(
      (ab) =>
        ab.kind === "replacement" &&
        (ab.forgeHead.includes("ETBTapped") ||
          ab.operations.some((op) => op.op === "enter-tapped")),
    );
    const isInstantOrFlash =
      face.types.includes("Instant") ||
      face.keywords.some((kw) => kw.toLowerCase() === "flash");

    for (const ab of face.abilities) {
      const ops = flattenForgeOps(ab.operations);
      const searchOp = ops.find((op) => op.op === "tutor-search");
      if (!searchOp) continue;

      const timing: ForgeTutorCostAndTimingFact["timing"] =
        ab.kind === "triggered"
          ? "triggered"
          : ab.kind === "activated"
            ? ab.isSorceryTiming
              ? "sorcery"
              : "priority"
            : isInstantOrFlash
              ? "priority"
              : "sorcery";

      const costItems = ab.costs?.items ?? [];
      let activationManaStatus: ForgeTutorCostAndTimingFact["activationManaStatus"] = "fixed";
      let activationManaValue: number | null = 0;
      if (ab.kind === "activated" && ab.costs) {
        const hasVariableMana = costItems.some((c) => c.kind === "mana" && c.hasX);
        const hasOtherUnparsed = costItems.some((c) => c.kind === "other");
        if (hasVariableMana) {
          activationManaStatus = "symbolic";
          activationManaValue = null;
        } else if (hasOtherUnparsed) {
          activationManaStatus = "unquantified";
          activationManaValue = null;
        } else {
          activationManaValue = ab.costs.totalManaValue;
        }
      }

      const destination = mapForgeDestination(
        searchOp.destinationZone,
        `${searchOp.statement} ${ab.description ?? ""}`,
      );

      facts.push({
        oracleId: ir.oracleId,
        faceIndex: face.faceIndex,
        abilityId: ab.abilityId,
        kind: ab.kind,
        timing,
        entersTapped,
        activationManaValue,
        activationManaStatus,
        tapsSelf: Boolean(ab.costs?.tapsSelf),
        sacrificesSelf: Boolean(ab.costs?.sacrificesSelf),
        oncePerTurn: ab.oncePerTurn,
        destination,
        nonManaCostKinds: [
          ...new Set(costItems.filter((c) => c.kind !== "mana").map((c) => c.kind)),
        ].sort(),
        costItems,
      });
    }
  }
  return facts;
}
