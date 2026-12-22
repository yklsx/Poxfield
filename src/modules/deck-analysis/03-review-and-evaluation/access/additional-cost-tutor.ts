import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { bindPhysicalAccessSource, validatePhysicalAccessState } from "./access-window";
import { createBoundManaExecutor, type ManaWindowState } from "./mana-window";
import { payWindowCosts, validateWindowCostExpressions } from "../kernel/plan-window-state";
import { reconcileDynamicTutorState, type DynamicTutorState } from "./dynamic-tutor";
import { resolveAndVerifyPinnedRules } from "@/modules/data-foundation/semantics/compact-rules-reference";

type Basic = Parameters<typeof bindPhysicalAccessSource>[0];
type Ref = { oracleId: string; definitionId: string };
class UnsupportedAdditionalTutor extends Error {}
function need(value: unknown, reason: string): asserts value {
  if (!value) throw new UnsupportedAdditionalTutor(reason);
}
export const BOUND_ADDITIONAL_TUTOR_POLICY = Object.freeze({
  version: "BoundAdditionalTutorPolicy@1",
  scope: "selected-paid-extra-sacrifice-and-single-search",
  cost: "one-controlled-physical-creature-before-search",
  resolution: "unrestricted-library-card-to-hand-and-shuffle",
  lifecycle: "shared-source-policy-3-with-explicit-commander-destination",
  departure: "no-unmodeled-departure-trigger-or-replacement",
  rules: [
    "118.8",
    "601.2f",
    "601.2h",
    "608.2c",
    "701.21a",
    "701.23a",
    "701.23d",
    "701.24a",
    "903.9a",
  ],
});

/** A narrow printed grammar is checked against both original source abilities.
 * Nothing is stripped from the source or rebound as a cheaper ordinary tutor. */
export function compileBoundAdditionalCostTutorProgram(basic: Basic, ref: Ref) {
  const { card, fact, source, bind } = bindPhysicalAccessSource(basic, ref);
  try {
    const a = source.ability,
      face = source.face;
    need(
      fact.faces.length === 1 &&
        face.manaCost &&
        !face.hasVariableMana &&
        face.cardTypes.some((t) => ["Instant", "Sorcery"].includes(t)),
      "Additional tutor needs a fixed single hand-cast spell",
    );
    need(
      a.kind === "spell" &&
        "instructions" in a &&
        "queries" in a &&
        "conditions" in a &&
        "quantities" in a &&
        a.conditions.length === 0,
      "Additional tutor has unsupported resolution conditions",
    );
    need(
      a.functionScope.kind === "zones" && a.functionScope.zones.join(",") === "stack",
      "Additional tutor needs its bound stack scope",
    );
    need(
      card.profile.abilities.length === 2 &&
        card.profile.unmodeledLines.length === 0 &&
        (!("ruleProcedures" in card.profile) || card.profile.ruleProcedures.length === 0),
      "Additional tutor needs complete two-ability source coverage",
    );
    const otherIndex = card.profile.abilities.findIndex((value) => value !== a),
      costSource = bind("/abilities/" + otherIndex),
      cost = costSource.ability;
    need(
      cost.kind === "static" &&
        "instructions" in cost &&
        "queries" in cost &&
        "conditions" in cost &&
        "quantities" in cost &&
        cost.conditions.length === 0 &&
        cost.quantities.length === 0 &&
        cost.functionScope.kind === "zones" &&
        cost.functionScope.zones.join(",") === "stack",
      "Additional cost needs an unconditional stack-scoped declaration",
    );
    need(
      cost.instructions.length === 1 &&
        cost.instructions[0].operation === "additional-cost" &&
        cost.instructions[0].statement ===
          "As an additional cost to cast this spell, sacrifice a creature you control." &&
        cost.instructions[0].quantityKeys.length === 0,
      "Additional casting cost differs from its bound sacrifice",
    );
    need(cost.queries.length === 1, "Additional sacrifice has extra object requirements");
    const q = cost.queries[0];
    need(
      q.kind === "objects" &&
        q.location.kind === "zone" &&
        q.location.zone === "battlefield" &&
        q.selection === "chosen" &&
        q.perspective === "you" &&
        q.relation === "controlled-by" &&
        cost.instructions[0].queryKeys.join(",") === q.queryKey,
      "Sacrifice must choose a creature on the controlled battlefield",
    );
    need(
      q.objects.anyOf.length === 1 &&
        q.objects.anyOf[0].allOf.length === 1 &&
        q.objects.anyOf[0].allOf[0].kind === "card-type" &&
        q.objects.anyOf[0].allOf[0].operator === "is" &&
        q.objects.anyOf[0].allOf[0].value === "Creature",
      "Additional sacrifice selector must match the printed creature requirement",
    );
    need(
      /^As an additional cost to cast this spell, sacrifice a creature\.\nSearch your library for a card, put that card into your hand, then shuffle\.$/.test(
        face.oracleText ?? "",
      ),
      "Printed additional tutor clauses are outside the bound grammar",
    );
    need(
      a.instructions.length === 3 &&
        a.instructions[0].operation === "search" &&
        a.instructions[0].statement === "Search your library for a card." &&
        a.instructions[1].operation === "move-zone" &&
        a.instructions[1].statement === "Put that card into your hand." &&
        a.instructions[2].operation === "shuffle" &&
        /^(?:Then )?[Ss]huffle your library\.$/.test(a.instructions[2].statement),
      "Search, placement and shuffle must all match the source",
    );
    const objects = a.queries.filter((q) => q.kind === "objects"),
      players = a.queries.filter((q) => q.kind === "players");
    need(
      objects.length === 1 &&
        objects[0].kind === "objects" &&
        objects[0].location.kind === "zone" &&
        objects[0].location.zone === "library" &&
        objects[0].selection === "chosen" &&
        objects[0].perspective === "you" &&
        objects[0].relation === "owned-by",
      "Search must select from the actual owned library",
    );
    const target = objects[0];
    need(
      target.objects.anyOf.length === 1 &&
        target.objects.anyOf[0].allOf.length === 1 &&
        target.objects.anyOf[0].allOf[0].kind === "object-kind" &&
        target.objects.anyOf[0].allOf[0].value === "card",
      "Printed unrestricted search cannot carry a hidden selector",
    );
    need(
      players.length === 1 &&
        players[0].kind === "players" &&
        players[0].players === "you" &&
        a.queries.length === 2,
      "Additional tutor has an unsupported player query",
    );
    const player = players[0];
    need(
      a.instructions[0].queryKeys.includes(target.queryKey) &&
        a.instructions[1].queryKeys.includes(target.queryKey) &&
        a.instructions[2].queryKeys.includes(player.queryKey) &&
        a.instructions.every(
          (i) =>
            i.queryKeys.every((key) => [target.queryKey, player.queryKey].includes(key)) &&
            i.quantityKeys.every((key) =>
              a.quantities.some(
                (v) => v.quantityKey === key && v.kind === "constant" && v.value === 1,
              ),
            ),
        ),
      "Additional tutor clauses have detached or non-single references",
    );
    need(
      a.quantities.every((v) => v.kind === "constant" && v.value === 1),
      "Additional tutor has unsupported quantities",
    );
    const evidenceIds = new Set<string>(),
      lines = new Set<number>();
    for (const ability of [a, cost])
      for (const index of ability.origin.lineIndexes) {
        const line = face.abilityLines.find((line) => line.lineIndex === index);
        if (
          !line ||
          line.evidence.sourceId !== fact.oracleId ||
          line.evidence.excerpt !== line.text
        )
          throw Error("Detached additional tutor original evidence");
        evidenceIds.add(line.evidence.evidenceId);
        lines.add(index);
      }
    need(
      face.abilityLines.every((line) => lines.has(line.lineIndex)),
      "Additional tutor has uncovered source text",
    );
    const payment = validateWindowCostExpressions([face.manaCost]);
    need(payment.supported, "Unsupported additional tutor mana expression");
    const body = {
      schemaVersion: "BoundAdditionalTutorProgram@1" as const,
      visibility: "internal" as const,
      policy: BOUND_ADDITIONAL_TUTOR_POLICY,
      oracleId: fact.oracleId,
      definitionId: ref.definitionId,
      faceIndex: face.faceIndex,
      profileHash: card.profileHash,
      factHash: hash(fact),
      populationHash: hash(basic.cardFacts),
      printedManaCost: face.manaCost,
      canRespond: face.cardTypes.includes("Instant"),
      destination: "hand" as const,
      additionalCost: {
        kind: "sacrifice-controlled-creature" as const,
        definitionId: costSource.binding.definitionId,
        queryPointer: costSource.binding.pointer + "/queries/0",
        instructionPointer: costSource.binding.pointer + "/instructions/0",
      },
      evidenceIds: [...evidenceIds].sort(),
    };
    return { supported: true as const, program: { ...body, programHash: hash(body) } };
  } catch (error) {
    if (error instanceof UnsupportedAdditionalTutor)
      return { supported: false as const, reason: error.message };
    throw error;
  }
}

type Options = Omit<Parameters<typeof createBoundManaExecutor>[0], "basic">;
type Choice = {
  sacrificePhysicalId: string;
  targetPhysicalId: string | null;
  sacrificeDestination?: "graveyard" | "command";
};
export function createBoundAdditionalCostTutorExecutor(
  input: Basic,
  refs: Ref[],
  options: Options,
) {
  if (options.sourcePolicy !== "BoundManaSourcePolicy@3")
    throw Error("Additional casting sacrifice requires explicit source policy @3");
  const resolved = resolveAndVerifyPinnedRules(options.reference, options.reader);
  for (const rule of BOUND_ADDITIONAL_TUTOR_POLICY.rules)
    if (!resolved.allowedRuleSet.has(rule))
      throw Error("Additional tutor rule basis is incomplete: " + rule);
  const rules = Object.freeze({
    version: resolved.reference.version,
    sourceSha256: resolved.reference.sourceSha256,
    selectedRulesHash: resolved.reference.selectedRulesHash,
    ruleNumbers: BOUND_ADDITIONAL_TUTOR_POLICY.rules,
  });
  const basic = structuredClone(input),
    programs = new Map<
      string,
      Extract<
        ReturnType<typeof compileBoundAdditionalCostTutorProgram>,
        { supported: true }
      >["program"]
    >();
  for (const ref of refs) {
    const c = compileBoundAdditionalCostTutorProgram(basic, ref);
    if (!c.supported) throw Error("Unsupported prepared additional tutor: " + c.reason);
    programs.set(JSON.stringify([ref.oracleId, ref.definitionId]), c.program);
  }
  const resources = createBoundManaExecutor({ ...options, basic });
  return {
    execute(
      initial: ManaWindowState,
      ref: { physicalId: string; definitionId: string },
      choice: Choice,
    ) {
      const { cards, facts } = validatePhysicalAccessState(basic, initial),
        oracleId = cards.get(ref.physicalId),
        program = programs.get(JSON.stringify([oracleId, ref.definitionId]));
      if (!program) throw Error("Undeclared additional tutor source");
      if (
        !cards.has(choice.sacrificePhysicalId) ||
        (choice.targetPhysicalId !== null && !cards.has(choice.targetPhysicalId))
      )
        throw Error("Unknown physical additional tutor choice");
      if (
        choice.sacrificeDestination !== undefined &&
        !["graveyard", "command"].includes(choice.sacrificeDestination)
      )
        throw Error("Unknown sacrifice destination");
      const transitions: Array<{
          state: ManaWindowState;
          knownTopCount: 0;
          programHash: string;
          evidenceIds: string[];
        }> = [],
        result = (unsupported = false, reason: string | null = null) => ({
          schemaVersion: "BoundAdditionalTutorResolution@1" as const,
          visibility: "internal" as const,
          policyVersion: BOUND_ADDITIONAL_TUTOR_POLICY.version,
          inputHash: hash({
            basic,
            initial,
            ref,
            choice,
            policy: BOUND_ADDITIONAL_TUTOR_POLICY,
            rules,
          }),
          scope: BOUND_ADDITIONAL_TUTOR_POLICY.scope,
          rules,
          transitions,
          unsupported,
          reason,
          assumptions: [
            "Declared spell resolves without opposing responses; only supported own body lifecycles are supplied.",
            "Search follows payment; library order is forgotten after the returned shuffle.",
            "This selected resolution is not a full-route readiness or win-probability result.",
          ],
        });
      const field = resources.validateBattlefield(initial);
      if (!field.supported) return result(true, field.reason);
      if (
        initial.turn < 1 ||
        !initial.hand.includes(ref.physicalId) ||
        (initial.phase === "response" && !program.canRespond) ||
        !initial.battlefield.includes(choice.sacrificePhysicalId)
      )
        return result();
      const fodder = facts.get(cards.get(choice.sacrificePhysicalId)!)!,
        body = initial.permanents[choice.sacrificePhysicalId],
        face = fodder.faces.find((face) => face.faceIndex === body.faceIndex)!;
      if (!face.cardTypes.includes("Creature")) return result();
      const profile = basic.intrinsicCapabilities.cards.find((c) => c.oracleId === fodder.oracleId);
      if (!profile) throw Error("Additional sacrifice lacks its source profile");
      if (
        profile.profile.abilities.some(
          (a) =>
            a.kind === "triggered" &&
            a.origin.lineIndexes.some((index) =>
              /\bdies\b|\bleaves\b|\bput into .*graveyard\b/i.test(
                face.abilityLines.find((line) => line.lineIndex === index)?.text ?? "",
              ),
            ),
        )
      )
        return result(true, "Sacrifice has an unresolved departure trigger");
      if (fodder.zone === "command" && choice.sacrificeDestination === undefined)
        return result(true, "Commander sacrifice requires an explicit post-graveyard zone choice");
      if (fodder.zone !== "command" && choice.sacrificeDestination === "command") return result();
      if (
        choice.targetPhysicalId === null
          ? initial.library.length > 0
          : !initial.library.includes(choice.targetPhysicalId)
      )
        return result();
      for (const paid of payWindowCosts(
        {
          hand: {},
          battlefield: {},
          graveyard: {},
          command: {},
          tapped: {},
          mana: initial.mana,
          life: initial.life,
        },
        [program.printedManaCost],
      )) {
        let next = structuredClone(initial);
        next.mana = paid.mana;
        next.life = paid.life;
        next.battlefield = next.battlefield.filter((id) => id !== choice.sacrificePhysicalId);
        delete next.permanents[choice.sacrificePhysicalId];
        next[choice.sacrificeDestination ?? "graveyard"].push(choice.sacrificePhysicalId);
        if (options.dynamicTutorPolicy)
          next = reconcileDynamicTutorState(
            basic,
            initial as DynamicTutorState,
            next as DynamicTutorState,
          );
        next.hand = next.hand.filter((id) => id !== ref.physicalId);
        next.graveyard.push(ref.physicalId);
        if (choice.targetPhysicalId !== null) {
          next.library = next.library.filter((id) => id !== choice.targetPhysicalId);
          next.hand.push(choice.targetPhysicalId);
        }
        next.knownPhysicalIds = [
          ...new Set([
            ...next.knownPhysicalIds,
            choice.sacrificePhysicalId,
            ...(choice.targetPhysicalId ? [choice.targetPhysicalId] : []),
          ]),
        ].sort();
        const final = resources.validateBattlefield(next);
        if (!final.supported) return result(true, final.reason);
        transitions.push({
          state: next,
          knownTopCount: 0,
          programHash: program.programHash,
          evidenceIds: program.evidenceIds,
        });
      }
      return result(
        false,
        transitions.length ? null : "Shared mana or sacrifice cannot pay this tutor",
      );
    },
  };
}
