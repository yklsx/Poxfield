import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import {
  matchesSelectorOnCard,
  type SelectorAst,
} from "@/modules/data-foundation/semantics/selector-evaluator";
import {
  bindPhysicalAccessSource,
  matchesBoundPrintedTutorQuery,
  validatePhysicalAccessState,
  compileBoundComponentProgram,
  executeBoundConvokePayment,
} from "./access-window";
import { payWindowCosts, validateWindowCostExpressions } from "../kernel/plan-window-state";
import type { ManaWindowState } from "./mana-window";

type Basic = Parameters<typeof bindPhysicalAccessSource>[0];
type Ref = { oracleId: string; definitionId: string };
type Query = {
  queryKey: string;
  kind: string;
  selection?: string;
  perspective?: string;
  relation?: string;
  players?: string;
  qualifier?: string | null;
  location?: { kind: string; zone?: string; zones?: string[] };
  objects?: SelectorAst;
};
type Quantity = {
  quantityKey: string;
  kind: string;
  value?: number;
  queryKey?: string;
  symbol?: string;
  chosenAt?: string;
};
type Clause = {
  operation: string;
  statement: string;
  queryKeys: string[];
  quantityKeys: string[];
  keyword?: string;
  clauseKey: string;
  duration: string;
};
type Ability = {
  kind: string;
  origin: { faceIndex: number; lineIndexes: number[] };
  functionScope: { kind: string; zones?: string[] };
  queries: Query[];
  quantities: Quantity[];
  instructions: Clause[];
  conditions: Array<{
    kind: string;
    statement: string;
    queryKeys: string[];
    quantityKeys: string[];
  }>;
  costs?: Array<{
    kind: string;
    generic?: number;
    pips?: Record<string, number>;
    hybridSymbols?: string[];
    queryKey?: string;
    count?: number;
  }>;
  events?: Array<{ kind: string; statement: string; queryKeys: string[]; countBy: string }>;
  activationTiming?: string;
  resolution?: string;
  limit?: { kind: string };
};
class UnsupportedDynamicTutor extends Error {}
function need(value: unknown, reason: string): asserts value {
  if (!value) throw new UnsupportedDynamicTutor(reason);
}
const plain = (s: string) =>
  s
    .replace(/[’]/g, "'")
    .replace(/\s*\(v\d+(?:\s*\+\s*1)?\)/g, "")
    .replace(/\s+/g, " ")
    .trim();
const colors = ["W", "U", "B", "R", "G", "C"] as const;
export const BOUND_DYNAMIC_TUTOR_POLICY = Object.freeze({
  version: "BoundDynamicTutorPolicy@1",
  scope: "bound-paid-selected-search-and-own-entry-resolution",
  targetRelation: "chosen-X-or-pre-sacrifice-physical-mana-value",
  publicSearch: "a-public-zone-match-cannot-be-omitted",
  shuffle: "reset-known-order-only-when-library-is-searched",
  entry: "resolve-supported-own-entry-effects-before-readiness",
  continuous: "snapshot-creature-objects-after-search-before-entry-triggers-until-end-of-turn",
  maximumStates: 256,
  rules: [
    "107.3a",
    "202.3",
    "302.6",
    "400.7",
    "601.2b",
    "601.2h",
    "602.2",
    "602.5d",
    "603.2",
    "603.3",
    "603.3d",
    "608.2c",
    "611.2a",
    "611.2c",
    "701.21a",
    "701.23a",
    "701.23b",
    "701.24a",
    "702.10c",
    "702.51a",
    "702.51b",
    "704.5j",
    "903.9a",
  ],
});
type Program = {
  schemaVersion: "BoundDynamicTutorProgram@1";
  visibility: "internal";
  policy: typeof BOUND_DYNAMIC_TUTOR_POLICY;
  oracleId: string;
  definitionId: string;
  faceIndex: number;
  profileHash: string;
  populationHash: string;
  factHash: string;
  programHash: string;
  evidenceIds: string[];
  sourceMode: "activated" | "spell";
  castingCost: string;
  activationCost: string | null;
  convoke: boolean;
  creature: boolean;
  haste: boolean;
  legendary: boolean;
  name: string;
  timing: "sorcery" | "priority";
  destination: "battlefield";
  searchZones: Array<"library" | "graveyard">;
  targetRule: { kind: "sacrificed-mana-value-plus-one" | "chosen-X-or-less" };
  buff: { threshold: number } | null;
  targetSelector: SelectorAst;
  sacrificeQueryKey: string | null;
  candidateOracleIds: string[];
};
export type DynamicTutorState = ManaWindowState & {
  tutorContinuousEffects?: Array<{
    sourceDefinitionId: string;
    powerDelta: number;
    toughnessDelta: number;
    haste: true;
    expiresTurn: number;
    creaturePhysicalIds: string[];
  }>;
  dynamicEntryReceipts?: Record<
    string,
    {
      entryProgramHash: string;
      enteredTurn: number;
      controllerSinceTurn: number;
      faceIndex: number;
    }
  >;
};
export const BOUND_DYNAMIC_TUTOR_EXECUTION_POLICY = Object.freeze({
  version: "BoundDynamicTutorExecutionPolicy@1",
  resolution: BOUND_DYNAMIC_TUTOR_POLICY,
  entries: "source-bound-own-entry-resolved-receipts",
  effects: "current-object-and-controller-turn-lifetime",
  reuse: "no-effect-survives-zone-change",
  characteristics: "printed-face-plus-declared-active-effects",
});
type Action = {
  kind: "cast" | "activate" | "deploy";
  physicalId: string;
  definitionId: string;
  chosenX?: number;
  sacrificePhysicalId?: string;
  sacrificeDestination?: "graveyard" | "command";
  convokePayments?: Array<{ physicalId: string; paysFor: "generic" | "W" | "U" | "B" | "R" | "G" }>;
};
type EntryChoice = {
  returnPhysicalId?: string | null;
  performSearch?: boolean;
  targetPhysicalId?: string | null;
};
type Choice = {
  searchZones: Array<"library" | "graveyard">;
  targetPhysicalId: string | null;
  entryChoice?: EntryChoice;
};
type Transition = {
  state: DynamicTutorState;
  knownTopCount: 0 | null;
  programHash: string;
  evidenceIds: string[];
  entryEffectsResolved: true;
  shuffleEvents: Array<{ definitionId: string; sourcePhysicalId: string }>;
};
function creatureSelector(query: Query, card: boolean) {
  return (
    query.objects &&
    query.objects.anyOf.length > 0 &&
    query.objects.anyOf.every(
      (branch) =>
        branch.allOf.some(
          (p) => p.kind === "card-type" && p.operator === "is" && p.value === "Creature",
        ) &&
        branch.allOf.every(
          (p) =>
            (p.kind === "card-type" && p.operator === "is" && p.value === "Creature") ||
            (p.kind === "object-kind" && p.value === (card ? "card" : "permanent")),
        ),
    )
  );
}
function playerQuery(query: Query) {
  return query.kind === "players" && query.players === "you";
}
function abilityGrammar(raw: unknown): Ability {
  const a = raw as Ability;
  need(
    a &&
      Array.isArray(a.queries) &&
      Array.isArray(a.quantities) &&
      Array.isArray(a.instructions) &&
      Array.isArray(a.conditions),
    "Dynamic tutor needs complete query, quantity and condition grammar",
  );
  return a;
}
function bind(basic: Basic, ref: Ref) {
  const result = bindPhysicalAccessSource(basic, ref),
    { card, fact, source } = result;
  const covered = new Set<number>(),
    evidenceIds = new Set<string>();
  for (const [index, raw] of card.profile.abilities.entries()) {
    const b = result.bind("/abilities/" + index);
    need(raw.origin.faceIndex === source.face.faceIndex, "Unselected dynamic tutor face");
    for (const i of raw.origin.lineIndexes) {
      const line = b.face.abilityLines.find((line) => line.lineIndex === i);
      if (!line || line.evidence.sourceId !== fact.oracleId || line.evidence.excerpt !== line.text)
        throw Error("Detached dynamic tutor source evidence");
      covered.add(i);
      evidenceIds.add(line.evidence.evidenceId);
    }
  }
  need(
    fact.faces.length === 1 &&
      source.face.abilityLines.every((line) => covered.has(line.lineIndex)),
    "Dynamic tutor needs complete single-face source coverage",
  );
  const ability = abilityGrammar(source.ability),
    qkeys = new Set(ability.queries.map((q) => q.queryKey)),
    vkeys = new Set(ability.quantities.map((v) => v.quantityKey));
  need(
    qkeys.size === ability.queries.length && vkeys.size === ability.quantities.length,
    "Duplicate dynamic tutor grammar identities",
  );
  for (const clause of [...ability.instructions, ...ability.conditions])
    need(
      clause.queryKeys.every((k) => qkeys.has(k)) && clause.quantityKeys.every((k) => vkeys.has(k)),
      "Detached dynamic tutor clause references",
    );
  return { ...result, ability, evidenceIds: [...evidenceIds].sort() };
}

/** The printed source and its bound grammar must agree. Dynamic pools are
 * resolved from the paid physical state, never taken from static upper bounds. */
export function compileBoundDynamicTutorProgram(basic: Basic, ref: Ref) {
  try {
    const { card, fact, source, ability: a, evidenceIds } = bind(basic, ref),
      face = source.face;
    need(face.manaCost, "Dynamic tutor has no established casting or deployment cost");
    const searches = a.instructions.filter((i) => i.operation === "search"),
      moves = a.instructions.filter((i) => i.operation === "move-zone"),
      shuffles = a.instructions.filter((i) => i.operation === "shuffle");
    need(
      searches.length === 1 && moves.length === 1 && shuffles.length === 1,
      "Dynamic tutor needs one search, placement and shuffle",
    );
    const targetQueries = a.queries.filter(
      (q) => q.kind === "objects" && searches[0].queryKeys.includes(q.queryKey),
    );
    need(targetQueries.length === 1, "Ambiguous dynamic search selector");
    const target = targetQueries[0];
    need(
      creatureSelector(target, true) &&
        target.perspective === "you" &&
        target.relation === "owned-by" &&
        ["chosen", "up-to"].includes(target.selection ?? "") &&
        moves[0].queryKeys.includes(target.queryKey),
      "Dynamic creature selector or placement is not bound",
    );
    need(
      a.instructions.indexOf(searches[0]) < a.instructions.indexOf(moves[0]) &&
        a.instructions.indexOf(moves[0]) < a.instructions.indexOf(shuffles[0]),
      "Dynamic tutor instruction order differs from source",
    );
    let sourceMode: "activated" | "spell",
      activationCost: string | null = null,
      convoke = false,
      buff: Program["buff"] = null,
      sacrificeQueryKey: string | null = null;
    let searchZones: Program["searchZones"],
      targetRule: Program["targetRule"],
      timing: Program["timing"];
    const printed = face.oracleText ?? "",
      body = printed
        .split("\n")
        .filter((line) => !/^Convoke\b/.test(line) && !/^\(\{[WUBRG]\/P\}/.test(line))
        .join("\n");
    if (a.kind === "activated") {
      need(
        face.cardTypes.some((t) => ["Artifact", "Creature", "Enchantment"].includes(t)) &&
          a.activationTiming === "sorcery" &&
          a.resolution === "stack" &&
          a.limit?.kind === "none-stated",
        "Dynamic activated source needs its battlefield and sorcery lifecycle",
      );
      need(
        a.functionScope.kind === "zones" && a.functionScope.zones?.join(",") === "battlefield",
        "Wrong activated tutor scope",
      );
      const m = body.match(
        /^((?:\{(?:\d+|[WUBRGC](?:\/P)?)\})+), \{T\}, Sacrifice a creature: Search your library for a creature card with mana value equal to 1 plus the sacrificed creature's mana value, put that card onto the battlefield, then shuffle\. Activate only as a sorcery\.$/,
      );
      need(m, "Activated dynamic tutor is outside the bound sacrifice-successor grammar");
      activationCost = m[1];
      need(
        validateWindowCostExpressions([face.manaCost, activationCost]).supported,
        "Unsupported dynamic tutor mana expression",
      );
      need(
        a.costs?.length === 3 && a.costs.filter((c) => c.kind === "tap-source").length === 1,
        "Incomplete physical activation costs",
      );
      const mana = a.costs.find((c) => c.kind === "mana" || c.kind === "hybrid-mana"),
        sacrifice = a.costs.find((c) => c.kind === "sacrifice");
      need(
        mana && sacrifice?.count === 1 && sacrifice.queryKey,
        "Dynamic tutor needs one bound creature sacrifice",
      );
      const pips = { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 },
        hybrids: string[] = [];
      let generic = 0;
      for (const s of activationCost.match(/\{[^}]+\}/g) ?? []) {
        const t = s.slice(1, -1);
        if (/^\d+$/.test(t)) generic += Number(t);
        else if (t.includes("/")) hybrids.push(s);
        else pips[t as keyof typeof pips]++;
      }
      need(
        Number.isSafeInteger(generic) &&
          mana.generic === generic &&
          hash(mana.pips) === hash(pips) &&
          hash(mana.hybridSymbols ?? []) === hash(hybrids),
        "Printed activation mana contradicts bound cost",
      );
      const costQuery = a.queries.find((q) => q.queryKey === sacrifice.queryKey);
      need(
        costQuery &&
          creatureSelector(costQuery, false) &&
          costQuery.location?.kind === "zone" &&
          costQuery.location.zone === "battlefield" &&
          costQuery.selection === "chosen" &&
          costQuery.perspective === "you" &&
          costQuery.relation === "controlled-by",
        "Sacrifice selector is outside the controlled battlefield",
      );
      need(
        a.queries.every((q) => q === target || q === costQuery || playerQuery(q)),
        "Additional activated tutor queries need state",
      );
      const mv = a.quantities.find(
          (v) => v.kind === "mana-value" && v.queryKey === costQuery.queryKey,
        ),
        one = a.quantities.find((v) => v.kind === "constant" && v.value === 1);
      need(
        mv &&
          one &&
          a.quantities.length === 2 &&
          searches[0].quantityKeys.includes(mv.quantityKey) &&
          searches[0].quantityKeys.includes(one.quantityKey) &&
          moves[0].quantityKeys.includes(one.quantityKey),
        "Sacrificed mana value is not the bound predecessor",
      );
      need(
        plain(searches[0].statement) ===
          "Search your library for a creature card with mana value equal to 1 plus the sacrificed creature's mana value." &&
          plain(target.qualifier ?? "") ===
            "a creature card in your library with mana value equal to 1 plus the sacrificed creature's mana value",
        "Dynamic mana-value restriction differs from printed search",
      );
      need(
        a.conditions.length === 2 &&
          a.conditions.some(
            (c) =>
              c.kind === "activation" &&
              /^Activate only as a sorcery \(during a main phase of your turn when the stack is empty and you have priority\)\.$/.test(
                c.statement,
              ),
          ) &&
          a.conditions.some(
            (c) =>
              c.kind === "resolution" &&
              plain(c.statement) ===
                "Found creature card must have mana value equal to 1 plus the sacrificed creature's mana value." &&
              c.queryKeys.includes(target.queryKey) &&
              c.queryKeys.includes(costQuery.queryKey) &&
              c.quantityKeys.includes(mv.quantityKey) &&
              c.quantityKeys.includes(one.quantityKey),
          ),
        "Activated tutor has uncovered conditions",
      );
      need(
        a.instructions.length === 3 &&
          moves[0].statement === "Put that card onto the battlefield." &&
          shuffles[0].statement === "Shuffle your library.",
        "Activated tutor has other resolution effects",
      );
      need(
        target.location?.kind === "zone" && target.location.zone === "library",
        "Activated tutor search zone is not the library",
      );
      sourceMode = "activated";
      timing = "sorcery";
      searchZones = ["library"];
      targetRule = { kind: "sacrificed-mana-value-plus-one" };
      sacrificeQueryKey = costQuery.queryKey;
    } else {
      need(
        a.kind === "spell" &&
          face.cardTypes.some((t) => ["Instant", "Sorcery"].includes(t)) &&
          a.functionScope.kind === "zones" &&
          a.functionScope.zones?.join(",") === "stack",
        "Dynamic spell needs its stack scope",
      );
      need(
        /^\{X\}(?:\{(?:\d+|[WUBRGC])\})+$/.test(face.manaCost),
        "Dynamic search spell requires an explicit single X and fixed remaining symbols",
      );
      const x = a.quantities.find(
          (v) => v.kind === "chosen-value" && v.symbol === "X" && v.chosenAt === "casting",
        ),
        one = a.quantities.find((v) => v.kind === "constant" && v.value === 1);
      need(
        x &&
          one &&
          searches[0].quantityKeys.includes(x.quantityKey) &&
          searches[0].quantityKeys.includes(one.quantityKey),
        "X or singular search quantity is not source-bound",
      );
      if (
        /^Search your library for a creature card with mana value X or less, put it onto the battlefield, then shuffle\.$/.test(
          body,
        )
      ) {
        searchZones = ["library"];
        need(
          target.location?.kind === "zone" &&
            target.location.zone === "library" &&
            a.quantities.length === 2 &&
            !a.conditions.length &&
            a.instructions.length === 3,
          "Single-library X tutor has other conditions or zones",
        );
        need(
          [
            "creature card with mana value X or less in your library",
            "with mana value X or less",
          ].includes(plain(target.qualifier ?? "")) &&
            plain(searches[0].statement) ===
              "Search your library for up to one creature card with mana value X or less." &&
            moves[0].statement ===
              "If a matching creature card was found, put it onto the battlefield." &&
            shuffles[0].statement === "Then shuffle your library.",
          "X tutor clauses differ from the printed resolution",
        );
      } else {
        const m = body.match(
          /^Search your library and\/or graveyard for a creature card with mana value X or less and put it onto the battlefield\. If you search your library this way, shuffle\. If X is (\d+) or more, creatures you control get \+X\/\+X and gain haste until end of turn\.$/,
        );
        need(m, "Dynamic spell is outside the supported X search grammar");
        const threshold = Number(m[1]);
        need(Number.isSafeInteger(threshold) && threshold > 0, "Invalid dynamic effect threshold");
        buff = { threshold };
        searchZones = ["library", "graveyard"];
        need(
          target.location?.kind === "zones" &&
            hash([...(target.location.zones ?? [])].sort()) === hash(["graveyard", "library"]) &&
            plain(target.qualifier ?? "") === "with mana value X or less",
          "Multi-zone tutor has a different selection",
        );
        const ten = a.quantities.find((v) => v.kind === "constant" && v.value === threshold);
        need(
          ten &&
            a.quantities.length === 3 &&
            a.conditions.length === 2 &&
            a.instructions.length === 5,
          "Multi-zone tutor quantities or effects are incomplete",
        );
        const affected = a.queries.find((q) => q.kind === "objects" && q !== target);
        need(
          affected &&
            creatureSelector(affected, false) &&
            affected.selection === "all" &&
            affected.location?.kind === "zone" &&
            affected.location.zone === "battlefield" &&
            affected.perspective === "you" &&
            affected.relation === "controlled-by",
          "High-X beneficiaries are not controlled creatures",
        );
        need(
          a.queries.every((q) => q === target || q === affected || playerQuery(q)),
          "Additional high-X queries need state",
        );
        need(
          a.conditions.some(
            (c) => c.statement === "If you search your library this way, shuffle.",
          ) &&
            a.conditions.some(
              (c) =>
                c.statement ===
                  `If X is ${threshold} or more, creatures you control get +X/+X and gain haste until end of turn.` &&
                c.queryKeys.includes(affected.queryKey) &&
                c.quantityKeys.includes(x.quantityKey) &&
                c.quantityKeys.includes(ten.quantityKey),
            ),
          "High-X conditions do not match printed source",
        );
        const pt = a.instructions.find((i) => i.operation === "modify-power-toughness"),
          haste = a.instructions.find((i) => i.operation === "grant-keyword");
        need(
          pt &&
            haste &&
            pt.statement ===
              `If X is ${threshold} or more, creatures you control get +X/+X until end of turn.` &&
            haste.statement ===
              `If X is ${threshold} or more, creatures you control gain haste until end of turn.` &&
            haste.keyword === "haste" &&
            [pt, haste].every(
              (i) =>
                i.duration === "end-of-turn" &&
                i.queryKeys.includes(affected.queryKey) &&
                i.quantityKeys.includes(x.quantityKey) &&
                i.quantityKeys.includes(ten.quantityKey),
            ),
          "High-X power/toughness and haste effects differ from source",
        );
        need(
          searches[0].statement ===
            "Search your library and/or graveyard for a creature card with mana value X or less." &&
            moves[0].statement === "Put the found creature card onto the battlefield." &&
            shuffles[0].statement ===
              "If you searched your library this way, shuffle your library.",
          "Multi-zone placement or conditional shuffle differs from source",
        );
      }
      sourceMode = "spell";
      timing = face.cardTypes.includes("Instant") ? "priority" : "sorcery";
      targetRule = { kind: "chosen-X-or-less" };
      if (!buff)
        need(
          a.queries.every((q) => q === target || playerQuery(q)),
          "Additional X tutor selectors need state",
        );
    }
    for (const [index, raw] of card.profile.abilities.entries()) {
      if (raw === source.ability) continue;
      const other = abilityGrammar(raw),
        lines = raw.origin.lineIndexes.map(
          (i) => face.abilityLines.find((l) => l.lineIndex === i)!.text,
        );
      need(
        other.kind === "static" &&
          other.conditions.length === 0 &&
          other.instructions.length === 1 &&
          lines.length === 1,
        "Additional source abilities are not covered",
      );
      const op = other.instructions[0];
      if (
        op.operation === "keyword" &&
        op.keyword?.toLowerCase() === "convoke" &&
        sourceMode === "spell" &&
        /^Convoke \([^\n]*\)$/.test(lines[0])
      ) {
        need(!convoke, "Duplicate convoke ability");
        convoke = true;
      } else
        need(
          sourceMode === "activated" &&
            op.operation === "reminder-text" &&
            /^\(\{([WUBRG])\/P\} can be paid with either \{\1\} or 2 life\.\)$/.test(lines[0]),
          "Additional source static effect is not a payment reminder",
        );
    }
    const candidateOracleIds = basic.cardFacts
      .filter(
        (f) =>
          matchesSelectorOnCard(target.objects!, f, {
            sourceOracleId: fact.oracleId,
            zone: "library",
          }) === true,
      )
      .map((f) => f.oracleId)
      .sort();
    const compiledBody: Omit<Program, "programHash"> = {
      schemaVersion: "BoundDynamicTutorProgram@1",
      visibility: "internal",
      policy: BOUND_DYNAMIC_TUTOR_POLICY,
      oracleId: fact.oracleId,
      definitionId: ref.definitionId,
      faceIndex: face.faceIndex,
      profileHash: card.profileHash,
      populationHash: hash(basic.cardFacts),
      factHash: hash(fact),
      evidenceIds,
      sourceMode,
      castingCost: face.manaCost,
      activationCost,
      convoke,
      creature: face.cardTypes.includes("Creature"),
      haste: fact.keywords.includes("Haste"),
      legendary: face.supertypes.includes("Legendary"),
      name: face.name,
      timing,
      destination: "battlefield",
      searchZones,
      targetRule,
      buff,
      targetSelector: target.objects!,
      sacrificeQueryKey,
      candidateOracleIds,
    };
    return {
      supported: true as const,
      program: { ...compiledBody, programHash: hash(compiledBody) },
    };
  } catch (error) {
    if (error instanceof UnsupportedDynamicTutor)
      return { supported: false as const, reason: error.message };
    throw error;
  }
}

type EntryProgram =
  | {
      kind: "passive";
      entersTapped: boolean;
      legendary: boolean;
      name: string;
      evidenceIds: string[];
    }
  | {
      kind: "recover" | "search";
      definitionId: string;
      query: Query;
      optional: boolean;
      name: string;
      legendary: boolean;
      evidenceIds: string[];
    };
function compileEntry(basic: Basic, oracleId: string): EntryProgram {
  const passive = compileBoundComponentProgram(basic, { oracleId, faceIndex: 0 });
  if (passive.supported)
    return {
      kind: "passive",
      entersTapped: passive.program.entersTapped,
      legendary: passive.program.legendary,
      name: passive.program.name,
      evidenceIds: passive.program.evidenceIds,
    };
  const card = basic.intrinsicCapabilities.cards.find((c) => c.oracleId === oracleId),
    fact = basic.cardFacts.find((c) => c.oracleId === oracleId);
  need(
    card && fact && fact.faces.length === 1 && card.profile.abilities.length === 1,
    "Fetched creature has an unmodeled entry lifecycle",
  );
  const binding = card.abilities[0],
    {
      ability: a,
      source,
      evidenceIds,
    } = bind(basic, { oracleId, definitionId: binding.definitionId }),
    face = source.face;
  need(
    face.cardTypes.includes("Creature") &&
      /^\d+$/.test(face.toughness ?? "") &&
      Number(face.toughness) > 0 &&
      a.kind === "triggered" &&
      a.limit?.kind === "none-stated" &&
      !a.conditions.length &&
      a.events?.length === 1 &&
      a.events[0].kind === "zone-change" &&
      ["each-object", "each-event"].includes(a.events[0].countBy),
    "Fetched creature has an unmodeled entry trigger",
  );
  const eventQueries = a.queries.filter((q) => a.events![0].queryKeys.includes(q.queryKey));
  need(eventQueries.length === 1, "Ambiguous fetched source entry event");
  const eq = eventQueries[0];
  const eventText = a
    .events![0].statement.replaceAll("This " + face.name + " permanent", "This permanent")
    .replaceAll(face.name, "this creature");
  need(
    /^(?:When )?this (?:creature|permanent) enters(?: the battlefield)?(?: from any zone)?\.?$/i.test(
      eventText,
    ),
    "Fetched trigger event contradicts printed entry timing",
  );
  need(
    eq.kind === "objects" &&
      eq.relation === "controlled-by" &&
      eq.perspective === "you" &&
      ["source", "event-object"].includes(eq.selection ?? "") &&
      eq.objects?.anyOf.every(
        (branch) =>
          branch.allOf.some((p) => p.kind === "source-relation" && p.value === "source") &&
          branch.allOf.every(
            (p) =>
              (p.kind === "source-relation" && p.value === "source") ||
              (p.kind === "card-type" && p.operator === "is" && p.value === "Creature") ||
              (p.kind === "object-kind" && p.value === "permanent"),
          ),
      ),
    "Entry event is not exactly this physical source",
  );
  const text = (face.oracleText ?? "").replaceAll(face.name, "this creature"),
    prefix = text.match(/^When this creature enters(?: the battlefield)?, /);
  need(prefix, "Fetched trigger is not its printed entry");
  const effect = text.slice(prefix[0].length),
    body = {
      name: face.name,
      legendary: face.supertypes.includes("Legendary"),
      definitionId: binding.definitionId,
      evidenceIds,
      optional: true,
    };
  const recover = effect.match(
    /^you may return target (card|creature card) from your graveyard to your hand\.$/i,
  );
  if (recover) {
    const queries = a.queries.filter((q) => q !== eq);
    need(
      queries.length === 1 &&
        a.instructions.length === 1 &&
        a.instructions[0].operation === "move-zone",
      "Recovery entry has other effects",
    );
    const q = queries[0];
    need(
      q.selection === "target" &&
        q.location?.kind === "zone" &&
        q.location.zone === "graveyard" &&
        q.perspective === "you" &&
        q.relation === "owned-by" &&
        q.objects &&
        matchesBoundPrintedTutorQuery(
          "Search your library for a " + recover[1] + ", ",
          q.objects,
        ) &&
        a.instructions[0].queryKeys.includes(q.queryKey) &&
        /^You may return (?:the targeted card|target (?:creature )?card) from your graveyard to your hand(?: as this triggered ability resolves)?\.$/.test(
          a.instructions[0].statement,
        ),
      "Recovery target or movement differs from printed entry",
    );
    return { kind: "recover", query: q, ...body };
  }
  const match = effect.match(
    /^you may search your library for (an? (?:[A-Za-z]+ )?card(?: with mana value \d+ or less)?), reveal (?:it|that card), put (?:it|that card) into your hand, then shuffle\.$/i,
  );
  need(match, "Fetched entry effect is outside bound recovery or single tutor grammar");
  const searches = a.instructions.filter((i) => i.operation === "search"),
    moves = a.instructions.filter((i) => i.operation === "move-zone"),
    reveals = a.instructions.filter((i) => i.operation === "reveal-select"),
    shuffles = a.instructions.filter((i) => i.operation === "shuffle");
  need(
    a.instructions.length === 4 &&
      searches.length === 1 &&
      moves.length === 1 &&
      reveals.length === 1 &&
      shuffles.length === 1,
    "Fetched entry has additional effects",
  );
  const qs = a.queries.filter((q) => q.kind === "objects" && q !== eq);
  need(qs.length === 1, "Ambiguous fetched entry search");
  const q = qs[0];
  need(
    q.location?.kind === "zone" &&
      q.location.zone === "library" &&
      q.selection === "up-to" &&
      q.perspective === "you" &&
      q.relation === "owned-by" &&
      q.objects &&
      matchesBoundPrintedTutorQuery("Search your library for " + match[1] + ", ", q.objects) &&
      [searches[0], moves[0], reveals[0]].every((i) => i.queryKeys.includes(q.queryKey)) &&
      a.quantities.every((v) => v.kind === "constant" && v.value === 1),
    "Fetched tutor selection or reveal is not bound",
  );
  const quality = match[1].replace(/^an? /i, "");
  need(
    plain(searches[0].statement) === "You may search your library for up to one " + quality + "." &&
      /^If you find that (?:[A-Za-z]+ )?card, reveal it\.$/.test(reveals[0].statement) &&
      moves[0].statement === "Put the revealed card from your library into your hand." &&
      shuffles[0].statement === "If you chose to search your library, shuffle your library.",
    "Fetched entry clauses differ from the printed search, reveal, placement or shuffle",
  );
  need(
    a.instructions.indexOf(searches[0]) < a.instructions.indexOf(reveals[0]) &&
      a.instructions.indexOf(reveals[0]) < a.instructions.indexOf(moves[0]) &&
      a.instructions.indexOf(moves[0]) < a.instructions.indexOf(shuffles[0]),
    "Fetched tutor instruction order differs",
  );
  return { kind: "search", query: q, ...body };
}
function validateState(
  basic: Basic,
  state: DynamicTutorState,
  resolvingStackPhysicalIds: readonly string[] = [],
) {
  const bindings = validatePhysicalAccessState(basic, state, resolvingStackPhysicalIds);
  if (
    !Number.isSafeInteger(state.turn) ||
    state.turn < 1 ||
    Object.keys(state.permanents).length !== state.battlefield.length ||
    Object.keys(state.permanents).some((id) => !state.battlefield.includes(id))
  )
    throw Error("Invalid dynamic tutor permanent population");
  for (const id of state.battlefield) {
    const p = state.permanents[id];
    if (
      !p ||
      typeof p.tapped !== "boolean" ||
      !Number.isSafeInteger(p.enteredTurn) ||
      !Number.isSafeInteger(p.controllerSinceTurn) ||
      p.enteredTurn < 1 ||
      p.enteredTurn > p.controllerSinceTurn ||
      p.controllerSinceTurn > state.turn ||
      !bindings.facts.get(bindings.cards.get(id)!)?.faces.some((f) => f.faceIndex === p.faceIndex)
    )
      throw Error("Invalid dynamic tutor permanent timing");
  }
  for (const e of state.tutorContinuousEffects ?? []) {
    if (
      e.haste !== true ||
      !Number.isSafeInteger(e.powerDelta) ||
      e.powerDelta < 0 ||
      e.toughnessDelta !== e.powerDelta ||
      !Number.isSafeInteger(e.expiresTurn) ||
      e.expiresTurn < 1 ||
      !e.sourceDefinitionId ||
      new Set(e.creaturePhysicalIds).size !== e.creaturePhysicalIds.length ||
      e.creaturePhysicalIds.some((id) => !state.battlefield.includes(id))
    )
      throw Error("Invalid bound temporary creature effect");
  }
  return bindings;
}
export function compileBoundDynamicTutorEntryProgram(basic: Basic, oracleId: string) {
  try {
    const entry = compileEntry(basic, oracleId),
      card = basic.intrinsicCapabilities.cards.find((c) => c.oracleId === oracleId)!,
      fact = basic.cardFacts.find((c) => c.oracleId === oracleId)!;
    const body = {
      ...entry,
      schemaVersion: "BoundDynamicTutorEntryProgram@1" as const,
      oracleId,
      profileHash: card.profileHash,
      factHash: hash(fact),
    };
    return { supported: true as const, program: { ...body, programHash: hash(body) } };
  } catch (error) {
    if (error instanceof UnsupportedDynamicTutor)
      return { supported: false as const, reason: error.message };
    throw error;
  }
}
export function reconcileDynamicTutorState(
  basic: Basic,
  previous: DynamicTutorState,
  rawNext: DynamicTutorState,
  removedPhysicalIds: readonly string[] = [],
): DynamicTutorState {
  const next = structuredClone(rawNext),
    removed = new Set(removedPhysicalIds);
  for (const id of previous.battlefield) {
    const before = previous.permanents[id],
      after = next.permanents[id];
    if (
      !after ||
      before.enteredTurn !== after.enteredTurn ||
      before.controllerSinceTurn !== after.controllerSinceTurn ||
      before.faceIndex !== after.faceIndex
    )
      removed.add(id);
  }
  next.tutorContinuousEffects = (
    next.tutorContinuousEffects ??
    previous.tutorContinuousEffects ??
    []
  )
    .filter((e) => e.expiresTurn >= next.turn)
    .map((e) => ({
      ...e,
      creaturePhysicalIds: e.creaturePhysicalIds.filter(
        (id) => next.battlefield.includes(id) && !removed.has(id),
      ),
    }))
    .filter((e) => e.creaturePhysicalIds.length > 0);
  next.dynamicEntryReceipts = structuredClone(
    next.dynamicEntryReceipts ?? previous.dynamicEntryReceipts ?? {},
  );
  for (const id of Object.keys(next.dynamicEntryReceipts)) {
    const p = next.permanents[id],
      r = next.dynamicEntryReceipts[id];
    if (
      removed.has(id) ||
      !next.battlefield.includes(id) ||
      !p ||
      p.enteredTurn !== r.enteredTurn ||
      p.controllerSinceTurn !== r.controllerSinceTurn ||
      p.faceIndex !== r.faceIndex
    )
      delete next.dynamicEntryReceipts[id];
  }
  validateState(basic, next);
  return next;
}
export function getDynamicTutorCharacteristics(
  basic: Basic,
  state: DynamicTutorState,
  physicalId: string,
  resolvingStackPhysicalIds: readonly string[] = [],
) {
  const { facts, cards } = validateState(basic, state, resolvingStackPhysicalIds),
    permanent = state.permanents[physicalId];
  if (!permanent || !state.battlefield.includes(physicalId))
    throw Error("Dynamic characteristics require a present permanent");
  const fact = facts.get(cards.get(physicalId)!)!,
    face = fact.faces.find((f) => f.faceIndex === permanent.faceIndex)!;
  const effects = (state.tutorContinuousEffects ?? []).filter(
      (e) => e.expiresTurn >= state.turn && e.creaturePhysicalIds.includes(physicalId),
    ),
    numeric = (value: string | null) =>
      value !== null && /^-?\d+$/.test(value) ? Number(value) : null,
    power = numeric(face.power),
    toughness = numeric(face.toughness);
  return {
    schemaVersion: "BoundDynamicTutorCharacteristics@1" as const,
    creature: face.cardTypes.includes("Creature"),
    power: power === null ? null : power + effects.reduce((n, e) => n + e.powerDelta, 0),
    toughness:
      toughness === null ? null : toughness + effects.reduce((n, e) => n + e.toughnessDelta, 0),
    haste: fact.keywords.includes("Haste") || effects.some((e) => e.haste),
  };
}
export function validateDynamicTutorState(basic: Basic, state: DynamicTutorState) {
  const bindings = validateState(basic, state);
  for (const [id, receipt] of Object.entries(state.dynamicEntryReceipts ?? {})) {
    const p = state.permanents[id],
      card = bindings.cards.get(id);
    if (
      !p ||
      !state.battlefield.includes(id) ||
      p.enteredTurn !== receipt.enteredTurn ||
      p.controllerSinceTurn !== receipt.controllerSinceTurn ||
      p.faceIndex !== receipt.faceIndex
    )
      throw Error("Dynamic entry receipt belongs to a different object");
    const entry = compileBoundDynamicTutorEntryProgram(basic, card!);
    if (!entry.supported || entry.program.programHash !== receipt.entryProgramHash)
      throw Error("Dynamic entry receipt source mismatch");
  }
  return bindings;
}
export const DYNAMIC_TUTOR_PROPOSAL_POLICY = Object.freeze({
  version: "DynamicTutorProposalPolicy@1",
  sourceChoices: "one-legal-proposal-per-source",
  payment: "first-canonical-bound-payment",
  targets: "goal-zone-membership-then-declared-utility-then-mana-value-and-physical-identity",
  variableCost: "selected-target-mana-value-or-useful-haste-threshold",
  convoke: "mana-first-canonical-missing-symbols",
  information: "current-own-inventory-and-library-composition-never-hidden-order",
  optimality: "not-claimed",
});
export function createDynamicTutorPlanner(
  basic: Basic,
  sourceRefs: Array<{ physicalId: string; oracleId: string; definitionId: string }>,
  goals: Array<{
    slots: Array<{ zone: "hand" | "battlefield" | "graveyard" | "command"; physicalIds: string[] }>;
  }>,
  utilitySources: ReadonlySet<string>,
) {
  const programs = new Map<string, Program>(),
    entries = new Map<
      string,
      Extract<
        ReturnType<typeof compileBoundDynamicTutorEntryProgram>,
        { supported: true }
      >["program"]
    >(),
    unsupportedEntries: Array<{ oracleId: string; reason: string }> = [];
  for (const f of basic.cardFacts.filter((f) => f.faces[0]?.cardTypes.includes("Creature"))) {
    const entry = compileBoundDynamicTutorEntryProgram(basic, f.oracleId);
    if (entry.supported) entries.set(f.oracleId, entry.program);
    else unsupportedEntries.push({ oracleId: f.oracleId, reason: entry.reason });
  }
  for (const ref of sourceRefs) {
    const p = compileBoundDynamicTutorProgram(basic, ref);
    if (!p.supported) throw Error("Invalid dynamic planner source: " + p.reason);
    if (programs.has(ref.physicalId)) throw Error("Duplicate dynamic physical source");
    programs.set(ref.physicalId, p.program);
  }
  const executor = createBoundDynamicTutorExecutor(basic, sourceRefs, {
      executionPolicy: BOUND_DYNAMIC_TUTOR_EXECUTION_POLICY.version,
    }),
    facts = new Map(basic.cardFacts.map((f) => [f.oracleId, f]));
  const wanted = (id: string, zone: string) =>
    goals.reduce(
      (n, g) => n + g.slots.filter((s) => s.zone === zone && s.physicalIds.includes(id)).length,
      0,
    );
  function propose(state: DynamicTutorState, spend: () => void = () => {}) {
    if (!state.turn) return [];
    const byPhysical = new Map(state.cards.map((c) => [c.physicalId, c.oracleId])),
      out: Array<{
        action: Action;
        paidState: DynamicTutorState;
        transition: Transition;
        program: Program;
      }> = [];
    const priority = (id: string, zone: string) => [
      wanted(id, zone),
      utilitySources.has(id) ? 1 : 0,
      -facts.get(byPhysical.get(id)!)!.manaValue,
    ];
    const compare = (a: string, b: string, zone: string) => {
      const x = priority(a, zone),
        y = priority(b, zone);
      for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return y[i] - x[i];
      return a.localeCompare(b);
    };
    const canSelect = (id: string) => {
      const e = entries.get(byPhysical.get(id)!);
      return (
        (e && !e.legendary) ||
        Boolean(
          e &&
          !state.battlefield.some(
            (other) =>
              facts.get(byPhysical.get(other)!)!.faces[state.permanents[other].faceIndex].name ===
              e.name,
          ),
        )
      );
    };
    for (const [physicalId, p] of programs) {
      spend();
      const kind = state.hand.includes(physicalId)
        ? p.sourceMode === "spell"
          ? "cast"
          : "deploy"
        : state.battlefield.includes(physicalId) && p.sourceMode === "activated"
          ? "activate"
          : null;
      if (!kind) continue;
      const members = p.searchZones
        .flatMap((z) => state[z].map((id) => ({ id, zone: z })))
        .filter(({ id }) => p.candidateOracleIds.includes(byPhysical.get(id)!) && canSelect(id))
        .sort((a, b) => compare(a.id, b.id, "battlefield") || (a.zone === "graveyard" ? -1 : 1));
      const actions: Array<{
        action: Action;
        target: string | null;
        zone: "library" | "graveyard";
      }> = [];
      if (kind === "deploy")
        actions.push({
          action: { kind, physicalId, definitionId: p.definitionId },
          target: null,
          zone: "library",
        });
      else if (kind === "activate") {
        for (const member of members) {
          const targetMV = facts.get(byPhysical.get(member.id)!)!.manaValue;
          for (const sac of [...state.battlefield].sort((a, b) => compare(b, a, "battlefield"))) {
            spend();
            const f = facts.get(byPhysical.get(sac)!)!;
            if (!entries.has(f.oracleId) || f.manaValue + 1 !== targetMV) continue;
            actions.push({
              action: {
                kind,
                physicalId,
                definitionId: p.definitionId,
                sacrificePhysicalId: sac,
                ...(f.zone === "command" ? { sacrificeDestination: "graveyard" as const } : {}),
              },
              target: member.id,
              zone: member.zone,
            });
          }
        }
      } else {
        for (const member of [
          ...members,
          ...(members.length ? [] : [{ id: null, zone: "library" as const }]),
        ]) {
          const mv = member.id === null ? 0 : facts.get(byPhysical.get(member.id)!)!.manaValue,
            values = [mv];
          if (
            p.buff &&
            (state.battlefield.some(
              (id) =>
                utilitySources.has(id) && state.permanents[id].controllerSinceTurn >= state.turn,
            ) ||
              (member.id !== null && utilitySources.has(member.id)))
          )
            values.unshift(Math.max(mv, p.buff.threshold));
          for (const chosenX of [...new Set(values)]) {
            spend();
            const convokePayments: NonNullable<Action["convokePayments"]> = [],
              available = state.battlefield
                .filter(
                  (id) =>
                    !state.permanents[id].tapped &&
                    facts
                      .get(byPhysical.get(id)!)!
                      .faces[state.permanents[id].faceIndex].cardTypes.includes("Creature"),
                )
                .sort(),
              remaining = { ...state.mana };
            let generic = chosenX;
            if (p.convoke) {
              for (const color of ["W", "U", "B", "R", "G"] as const) {
                let need = (p.castingCost.match(new RegExp("\\{" + color + "\\}", "g")) ?? [])
                  .length;
                const paid = Math.min(need, remaining[color]);
                remaining[color] -= paid;
                need -= paid;
                for (const id of available) {
                  if (!need) break;
                  if (
                    convokePayments.some((c) => c.physicalId === id) ||
                    !facts
                      .get(byPhysical.get(id)!)!
                      .faces[state.permanents[id].faceIndex].colors.includes(color)
                  )
                    continue;
                  convokePayments.push({ physicalId: id, paysFor: color });
                  need--;
                }
              }
              generic = Math.max(0, generic - Object.values(remaining).reduce((n, v) => n + v, 0));
              for (const id of available) {
                if (!generic) break;
                if (convokePayments.some((c) => c.physicalId === id)) continue;
                convokePayments.push({ physicalId: id, paysFor: "generic" });
                generic--;
              }
            }
            actions.push({
              action: {
                kind,
                physicalId,
                definitionId: p.definitionId,
                chosenX,
                ...(p.convoke ? { convokePayments } : {}),
              },
              target: member.id,
              zone: member.zone,
            });
          }
        }
      }
      for (const candidate of actions) {
        spend();
        const prepared = executor.prepare(state, candidate.action);
        if (prepared.unsupported)
          throw Error("Unsupported declared dynamic payment: " + prepared.reason);
        const row = prepared.rows[0];
        if (!row) continue;
        const entry =
            candidate.target === null ? null : entries.get(byPhysical.get(candidate.target)!)!,
          choice: Choice =
            kind === "deploy"
              ? { searchZones: [], targetPhysicalId: null }
              : { searchZones: [candidate.zone], targetPhysicalId: candidate.target };
        if (entry && entry.kind !== "passive") {
          const zone = entry.kind === "recover" ? "graveyard" : "library",
            eligible = row.state[zone]
              .filter(
                (id) =>
                  matchesSelectorOnCard(entry.query.objects!, facts.get(byPhysical.get(id)!)!, {
                    sourceOracleId: byPhysical.get(candidate.target!)!,
                    zone,
                  }) === true,
              )
              .sort((a, b) => compare(a, b, "hand")),
            target = eligible[0] ?? null;
          choice.entryChoice =
            entry.kind === "recover"
              ? { returnPhysicalId: target }
              : { performSearch: target !== null, targetPhysicalId: target };
        }
        const resolved = row.resolve(choice);
        if (resolved.unsupported)
          throw Error("Unsupported declared dynamic resolution: " + resolved.reason);
        const transition = resolved.transitions[0];
        if (!transition) continue;
        out.push({ action: candidate.action, paidState: row.state, transition, program: p });
        break;
      }
    }
    return out;
  }
  return { programs, entries, unsupportedEntries, executor, propose };
}

/** A paid continuation captures the predecessor's MV before sacrifice. A
 * continuation is not a ready state: no unrelated action may interleave before
 * its selected search and supported entry effects finish. */
export function createBoundDynamicTutorExecutor(
  input: Basic,
  refs: Ref[],
  options?: { executionPolicy: "BoundDynamicTutorExecutionPolicy@1" },
) {
  if (options && options.executionPolicy !== BOUND_DYNAMIC_TUTOR_EXECUTION_POLICY.version)
    throw Error("Unknown dynamic tutor execution policy");
  const basic = structuredClone(input),
    programs = new Map<string, Program>();
  for (const ref of refs) {
    const c = compileBoundDynamicTutorProgram(basic, ref);
    if (!c.supported) throw Error("Unsupported dynamic tutor: " + c.reason);
    programs.set(JSON.stringify([ref.oracleId, ref.definitionId]), c.program);
  }
  const result = (
    transitions: Transition[],
    unsupported = false,
    reason: string | null = null,
  ) => ({
    schemaVersion: options
      ? ("BoundDynamicTutorResolution@2" as const)
      : ("BoundDynamicTutorResolution@1" as const),
    visibility: "internal" as const,
    policyVersion: options
      ? BOUND_DYNAMIC_TUTOR_EXECUTION_POLICY.version
      : BOUND_DYNAMIC_TUTOR_POLICY.version,
    scope: BOUND_DYNAMIC_TUTOR_POLICY.scope,
    transitions,
    unsupported,
    reason,
    assumptions: [
      "Selected source resolves without opposing responses, search prohibitions, cost modifiers or external event triggers.",
      "Returned library representative is unordered after a shuffle; caller must use knownTopCount, not its retained array order.",
      "Only supported own entry and native ongoing body effects resolve here; this is not a full combo or game-win proof.",
    ],
  });
  function prepare(initial: DynamicTutorState, action: Action) {
    if (!["cast", "activate", "deploy"].includes(action.kind))
      throw Error("Undeclared dynamic tutor operation");
    const { cards, facts } = validateState(basic, initial),
      oracleId = cards.get(action.physicalId),
      program = programs.get(JSON.stringify([oracleId, action.definitionId]));
    if (!program) throw Error("Undeclared dynamic tutor source");
    const rows: Array<{
        state: DynamicTutorState;
        resolve: (choice: Choice) => ReturnType<typeof result>;
      }> = [],
      finish = (unsupported = false, reason: string | null = null) => ({
        schemaVersion: "BoundDynamicTutorContinuation@1" as const,
        visibility: "internal" as const,
        scope: "paid-search-continuation-not-a-ready-state" as const,
        rows,
        unsupported,
        reason,
      });
    try {
      let bound: number | null = null;
      const normalized = structuredClone(initial);
      if (normalized.tutorContinuousEffects)
        normalized.tutorContinuousEffects = normalized.tutorContinuousEffects.filter(
          (e) => e.expiresTurn >= normalized.turn,
        );
      let payments: DynamicTutorState[] = [];
      if (action.kind === "deploy") {
        if (
          program.sourceMode !== "activated" ||
          !initial.hand.includes(action.physicalId) ||
          initial.phase !== "main" ||
          action.sacrificePhysicalId ||
          action.chosenX !== undefined ||
          action.convokePayments?.length
        )
          return finish();
        if (
          program.legendary &&
          initial.battlefield.some(
            (id) =>
              facts.get(cards.get(id)!)!.faces[initial.permanents[id].faceIndex].name ===
              program.name,
          )
        )
          return finish(true, "Source deployment requires an explicit legend-rule choice");
        payments = payWindowCosts(
          {
            hand: {},
            battlefield: {},
            graveyard: {},
            command: {},
            tapped: {},
            mana: normalized.mana,
            life: normalized.life,
          },
          [program.castingCost],
        ).map((p) => ({ ...structuredClone(normalized), mana: p.mana, life: p.life }));
      } else if (action.kind === "cast") {
        if (
          program.sourceMode !== "spell" ||
          !initial.hand.includes(action.physicalId) ||
          (initial.phase === "response" && program.timing !== "priority") ||
          action.sacrificePhysicalId
        )
          return finish();
        if (!Number.isSafeInteger(action.chosenX) || action.chosenX! < 0)
          throw Error("Dynamic tutor requires an explicit nonnegative safe-integer X");
        bound = action.chosenX!;
        if (program.convoke) {
          const paid = executeBoundConvokePayment(
            basic,
            normalized,
            { physicalId: action.physicalId, definitionId: action.definitionId },
            { chosenX: bound, convokePayments: action.convokePayments ?? [] },
          );
          if (paid.unsupported) return finish(true, paid.reason);
          payments = paid.transitions.map((p) => p.state);
        } else {
          if (action.convokePayments?.length) return finish();
          const cost = program.castingCost.replaceAll("{X}", "{" + bound + "}");
          payments = payWindowCosts(
            {
              hand: {},
              battlefield: {},
              graveyard: {},
              command: {},
              tapped: {},
              mana: normalized.mana,
              life: normalized.life,
            },
            [cost],
          ).map((p) => ({ ...structuredClone(normalized), mana: p.mana, life: p.life }));
        }
      } else {
        const source = initial.permanents[action.physicalId],
          sac = action.sacrificePhysicalId;
        if (
          program.sourceMode !== "activated" ||
          !source ||
          source.faceIndex !== program.faceIndex ||
          source.tapped ||
          initial.phase !== "main" ||
          !sac ||
          !initial.battlefield.includes(sac) ||
          action.chosenX !== undefined ||
          action.convokePayments?.length
        )
          return finish();
        const haste =
          program.haste ||
          (normalized.tutorContinuousEffects ?? []).some(
            (e) => e.haste && e.creaturePhysicalIds.includes(action.physicalId),
          );
        if (program.creature && !haste && source.controllerSinceTurn >= initial.turn)
          return finish();
        const fodder = facts.get(cards.get(sac)!)!,
          face = fodder.faces.find((f) => f.faceIndex === initial.permanents[sac].faceIndex)!;
        if (!face.cardTypes.includes("Creature")) return finish();
        need(
          fodder.faces.length === 1 &&
            Number.isSafeInteger(fodder.manaValue) &&
            fodder.manaValue >= 0,
          "Sacrifice mana value requires its current physical face",
        );
        bound = fodder.manaValue + 1;
        need(Number.isSafeInteger(bound), "Sacrificed mana-value successor exceeds capacity");
        const profile = basic.intrinsicCapabilities.cards.find(
          (c) => c.oracleId === fodder.oracleId,
        );
        need(
          profile && hash(profile.profile) === profile.profileHash,
          "Sacrifice has no bound lifecycle profile",
        );
        compileEntry(basic, fodder.oracleId);
        need(
          !profile.profile.abilities.some(
            (a) =>
              a.kind === "triggered" &&
              a.origin.lineIndexes.some((index) =>
                /\bdies\b|\bleaves\b|\bput into .*graveyard\b/i.test(
                  face.abilityLines.find((line) => line.lineIndex === index)?.text ?? "",
                ),
              ),
          ),
          "Sacrifice has an unresolved own departure trigger",
        );
        if (fodder.zone === "command")
          need(
            action.sacrificeDestination === "graveyard" ||
              action.sacrificeDestination === "command",
            "Commander sacrifice needs an explicit zone choice",
          );
        else if (action.sacrificeDestination === "command") return finish();
        payments = payWindowCosts(
          {
            hand: {},
            battlefield: {},
            graveyard: {},
            command: {},
            tapped: {},
            mana: normalized.mana,
            life: normalized.life,
          },
          [program.activationCost!],
        ).map((p) => ({ ...structuredClone(normalized), mana: p.mana, life: p.life }));
      }
      for (const paid of payments) {
        const next = structuredClone(paid),
          removeFromField = (id: string) => {
            next.battlefield = next.battlefield.filter((i) => i !== id);
            delete next.permanents[id];
            if (next.dynamicEntryReceipts) delete next.dynamicEntryReceipts[id];
            for (const e of next.tutorContinuousEffects ?? [])
              e.creaturePhysicalIds = e.creaturePhysicalIds.filter((i) => i !== id);
          };
        if (action.kind === "deploy") {
          next.hand = next.hand.filter((id) => id !== action.physicalId);
          next.battlefield.push(action.physicalId);
          next.permanents[action.physicalId] = {
            faceIndex: program.faceIndex,
            enteredTurn: next.turn,
            controllerSinceTurn: next.turn,
            tapped: false,
          };
        } else if (action.kind === "cast") {
          next.hand = next.hand.filter((id) => id !== action.physicalId);
          next.graveyard.push(action.physicalId);
        } else {
          next.permanents[action.physicalId].tapped = true;
          removeFromField(action.sacrificePhysicalId!);
          next[action.sacrificeDestination ?? "graveyard"].push(action.sacrificePhysicalId!);
        }
        const fixed = structuredClone(next);
        rows.push({
          state: structuredClone(fixed),
          resolve(choice) {
            try {
              if (action.kind === "deploy")
                return choice.targetPhysicalId !== null || choice.searchZones.length
                  ? result([])
                  : result([
                      {
                        state: structuredClone(fixed),
                        knownTopCount: null,
                        programHash: program.programHash,
                        evidenceIds: program.evidenceIds,
                        entryEffectsResolved: true,
                        shuffleEvents: [],
                      },
                    ]);
              if (
                !choice.searchZones.length ||
                new Set(choice.searchZones).size !== choice.searchZones.length ||
                choice.searchZones.some((z) => !program.searchZones.includes(z))
              )
                return result([]);
              const eligible = (id: string) => {
                const f = facts.get(cards.get(id)!)!;
                return (
                  program.candidateOracleIds.includes(f.oracleId) &&
                  (program.targetRule.kind === "chosen-X-or-less"
                    ? f.manaValue <= bound!
                    : f.manaValue === bound!)
                );
              };
              const members = choice.searchZones.flatMap((z) => fixed[z]).filter(eligible),
                selected = choice.targetPhysicalId;
              if (
                selected === null
                  ? choice.searchZones.includes("graveyard") && fixed.graveyard.some(eligible)
                  : !members.includes(selected)
              )
                return result([]);
              const resolved = structuredClone(fixed),
                shuffleEvents: Transition["shuffleEvents"] = [],
                entry = selected === null ? null : compileEntry(basic, cards.get(selected)!);
              let reset = false;
              const evidence = new Set(program.evidenceIds),
                shuffle = (definitionId: string, sourcePhysicalId: string) => {
                  reset = true;
                  shuffleEvents.push({ definitionId, sourcePhysicalId });
                };
              if (selected !== null && entry) {
                if (
                  entry.legendary &&
                  resolved.battlefield.some(
                    (id) =>
                      facts.get(cards.get(id)!)!.faces[resolved.permanents[id].faceIndex].name ===
                      entry.name,
                  )
                )
                  return result(
                    [],
                    true,
                    "Fetched legendary creature requires an explicit state-action choice",
                  );
                for (const z of choice.searchZones)
                  resolved[z] = resolved[z].filter((id) => id !== selected);
                resolved.battlefield.push(selected);
                resolved.permanents[selected] = {
                  faceIndex: 0,
                  enteredTurn: resolved.turn,
                  controllerSinceTurn: resolved.turn,
                  tapped: entry.kind === "passive" && entry.entersTapped,
                };
                resolved.knownPhysicalIds = [
                  ...new Set([...resolved.knownPhysicalIds, selected]),
                ].sort();
                entry.evidenceIds.forEach((id) => evidence.add(id));
              }
              if (choice.searchZones.includes("library"))
                shuffle(program.definitionId, action.physicalId);
              if (program.buff && bound! >= program.buff.threshold) {
                const creatures = resolved.battlefield
                  .filter((id) =>
                    facts
                      .get(cards.get(id)!)!
                      .faces.find((f) => f.faceIndex === resolved.permanents[id].faceIndex)!
                      .cardTypes.includes("Creature"),
                  )
                  .sort();
                (resolved.tutorContinuousEffects ??= []).push({
                  sourceDefinitionId: program.definitionId,
                  powerDelta: bound!,
                  toughnessDelta: bound!,
                  haste: true,
                  expiresTurn: resolved.turn,
                  creaturePhysicalIds: creatures,
                });
              }
              if (entry && entry.kind !== "passive") {
                const ec = choice.entryChoice ?? {};
                if (entry.kind === "recover") {
                  const target = ec.returnPhysicalId;
                  if (target !== undefined && target !== null) {
                    if (
                      !resolved.graveyard.includes(target) ||
                      matchesSelectorOnCard(entry.query.objects!, facts.get(cards.get(target)!)!, {
                        sourceOracleId: cards.get(selected!)!,
                        zone: "graveyard",
                      }) !== true
                    )
                      return result([]);
                    resolved.graveyard = resolved.graveyard.filter((id) => id !== target);
                    resolved.hand.push(target);
                    resolved.knownPhysicalIds = [
                      ...new Set([...resolved.knownPhysicalIds, target]),
                    ].sort();
                  }
                } else if (ec.performSearch) {
                  const target = ec.targetPhysicalId ?? null;
                  if (
                    target !== null &&
                    (!resolved.library.includes(target) ||
                      matchesSelectorOnCard(entry.query.objects!, facts.get(cards.get(target)!)!, {
                        sourceOracleId: cards.get(selected!)!,
                        zone: "library",
                      }) !== true)
                  )
                    return result([]);
                  if (target !== null) {
                    resolved.library = resolved.library.filter((id) => id !== target);
                    resolved.hand.push(target);
                    resolved.knownPhysicalIds = [
                      ...new Set([...resolved.knownPhysicalIds, target]),
                    ].sort();
                  }
                  shuffle(entry.definitionId, selected!);
                } else if (ec.targetPhysicalId !== undefined && ec.targetPhysicalId !== null)
                  return result([]);
              } else if (
                choice.entryChoice &&
                Object.values(choice.entryChoice).some(
                  (v) => v !== false && v !== null && v !== undefined,
                )
              )
                return result([]);
              if (options) {
                resolved.dynamicEntryReceipts ??= {};
                if (selected !== null) {
                  const compiled = compileBoundDynamicTutorEntryProgram(
                    basic,
                    cards.get(selected)!,
                  );
                  if (!compiled.supported) return result([], true, compiled.reason);
                  const p = resolved.permanents[selected];
                  resolved.dynamicEntryReceipts[selected] = {
                    entryProgramHash: compiled.program.programHash,
                    enteredTurn: p.enteredTurn,
                    controllerSinceTurn: p.controllerSinceTurn,
                    faceIndex: p.faceIndex,
                  };
                }
                resolved.tutorContinuousEffects ??= [];
                validateDynamicTutorState(basic, resolved);
              }
              validateState(basic, resolved);
              return result([
                {
                  state: resolved,
                  knownTopCount: reset ? 0 : null,
                  programHash: program.programHash,
                  evidenceIds: [...evidence].sort(),
                  entryEffectsResolved: true,
                  shuffleEvents,
                },
              ]);
            } catch (error) {
              if (error instanceof UnsupportedDynamicTutor) return result([], true, error.message);
              throw error;
            }
          },
        });
        if (rows.length > BOUND_DYNAMIC_TUTOR_POLICY.maximumStates)
          throw Error("Dynamic tutor payment capacity exceeded; no partial result");
      }
      return finish();
    } catch (error) {
      if (error instanceof UnsupportedDynamicTutor) return finish(true, error.message);
      throw error;
    }
  }
  return {
    prepare,
    execute(initial: DynamicTutorState, action: Action, choice: Choice) {
      const paid = prepare(initial, action);
      if (paid.unsupported) return result([], true, paid.reason);
      const transitions: Transition[] = [];
      for (const row of paid.rows) {
        const r = row.resolve(choice);
        if (r.unsupported) return result([], true, r.reason);
        transitions.push(...r.transitions);
      }
      return result(transitions);
    },
  };
}
