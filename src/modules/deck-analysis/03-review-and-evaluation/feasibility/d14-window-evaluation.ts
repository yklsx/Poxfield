import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import type { BasicAnalysisHandoffV9 } from "../../01-basic-analysis/basic-v2";
import type { FinalLedgerV2 } from "../contracts";
import {
  resolveAndVerifyPinnedRules,
  type PinnedRulesReference,
  type CompactArtifactReader,
} from "@/modules/data-foundation/semantics/compact-rules-reference";
import { compileBoundAccessProgram } from "../access/access-window";
import { projectResourceAccessModes } from "../../01-basic-analysis/roles/modes/resource-access-modes";
import { compileResourceAccessGrantProgram } from "../access/resource-permission-window";
import { createBoundManaExecutor } from "../access/mana-window";
import { analyzeSourceBoundTurnAccess } from "../access/source-bound-access";
import {
  jointWindowEvaluationSchema,
  sourceBoundTurnCalculationSchema,
  type JointWindowEvaluation,
  type PermissionActionCatalog,
} from "./joint-window-contracts";

type Basis = Parameters<typeof compileBoundAccessProgram>[0] &
  Pick<BasicAnalysisHandoffV9, "snapshot">;
type Ledger = Pick<FinalLedgerV2, "snapshotHash" | "finalPlan" | "comboStatuses">;
type Budget = {
  maximumStates: number;
  maximumEdges: number;
  maximumCompilerOperations: number;
  maximumArithmeticOperations: number;
  maximumIntegerBits: number;
};
export const D14_WINDOW_POLICY = Object.freeze({
  version: "D14WindowPolicy@2",
  openingDraws: 7,
  turns: [5, 7, 10] as readonly number[],
  retainsRawCalculationResults: true,
  emptyAcceptedCatalogStatus: "not-accepted",
  budget: {
    maximumStates: 10000,
    maximumEdges: 50000,
    maximumCompilerOperations: 1000000,
    maximumArithmeticOperations: 1000000,
    maximumIntegerBits: 4096,
  },
});
export type D14WindowRequest = {
  basic: Basis;
  ledger: Ledger;
  reference: PinnedRulesReference;
  /** Explicit development counterfactuals; the registered deck node uses policy defaults. */
  openingDraws?: number;
  turns?: number[];
  budget?: Budget;
};
export const D14_OPTIONAL_MODE_POLICY = Object.freeze({
  version: "D14OptionalModePolicy@1",
  pregamePlacement: "explicit-decline",
  sourceCastingPermissions: "not-executed",
  requireSourceBoundPermission: true,
});

function optionalSelfMode(
  ability: Basis["intrinsicCapabilities"]["cards"][number]["profile"]["abilities"][number],
  face: Basis["cardFacts"][number]["faces"][number],
) {
  if (ability.kind !== "static" || !("instructions" in ability) || !("queries" in ability))
    return null;
  const operation = (instruction: (typeof ability.instructions)[number]) => instruction.operation;
  const sourceQuery = (key: string) => {
    const query = ability.queries.find((query) => query.queryKey === key);
    return (
      query?.kind === "objects" &&
      query.selection === "source" &&
      query.perspective === "you" &&
      query.relation === "owned-by" &&
      query.objects.anyOf.length > 0 &&
      query.objects.anyOf.every((branch) =>
        branch.allOf.some(
          (predicate) => predicate.kind === "source-relation" && predicate.value === "source",
        ),
      )
    );
  };
  if (
    ability.instructions.length &&
    ability.instructions.every((instruction) =>
      ["cast-permission", "alternative-cost"].includes(String(operation(instruction))),
    ) &&
    ability.instructions
      .filter(
        (instruction) =>
          operation(instruction) === "cast-permission" ||
          operation(instruction) === "alternative-cost",
      )
      .every((instruction) => "queryKeys" in instruction && instruction.queryKeys.some(sourceQuery))
  )
    return "optional-self-casting-mode-not-selected";
  if (
    ability.functionScope.kind !== "zones" ||
    ability.functionScope.zones.length !== 1 ||
    ability.functionScope.zones[0] !== "hand" ||
    ability.origin.lineIndexes.length !== 1 ||
    operation(ability.instructions[0]) !== "choice"
  )
    return null;
  const line = face.abilityLines
    .find((line) => line.lineIndex === ability.origin.lineIndexes[0])!
    .text.replaceAll(face.name, "~")
    .trim();
  if (
    /^If this card is in your opening hand(?: and you're not the starting player)?, you may begin the game with (?:~|it|this card) on the battlefield(?: with a [A-Za-z]+ counter on it)?\.(?: If you do, exile a card from your hand\.)?$/.test(
      line,
    ) &&
    ability.instructions.every((instruction) =>
      ["choice", "move-zone", "put-counter"].includes(String(operation(instruction))),
    ) &&
    "queryKeys" in ability.instructions[0] &&
    ability.instructions[0].queryKeys.some(sourceQuery)
  )
    return "optional-pregame-placement-declined";
  return null;
}

/** No legacy draw velocity, independent mana marginal or MV-based route cost is
 * used here. Declared budgets are budget requirements, not proven combo fees. */
export function prepareD14Windows(
  request: D14WindowRequest,
  reader: CompactArtifactReader,
  options?: {
    recognizeOptionalSelfModes?: boolean;
    manaSourcePolicy?:
      "BoundManaSourcePolicy@1" | "BoundManaSourcePolicy@2" | "BoundManaSourcePolicy@3";
    resourcePermissions?: boolean;
    permanentTutorPolicy?: "BoundPermanentTutorPolicy@2";
    permanentTutorSources?: Array<{ oracleId: string; definitionId: string }>;
  },
) {
  const { basic, ledger } = request;
  if (basic.snapshot.contentHash !== ledger.snapshotHash)
    throw new Error("D-14 window snapshot mismatch");
  const rules = resolveAndVerifyPinnedRules(request.reference, reader).reference;
  const mana = createBoundManaExecutor({
    basic,
    reference: rules,
    reader,
    sourcePolicy: options?.manaSourcePolicy,
    ...(options?.permanentTutorPolicy
      ? { permanentTutorPolicy: options.permanentTutorPolicy }
      : {}),
    ...(options?.permanentTutorSources
      ? { permanentTutorSources: options.permanentTutorSources }
      : {}),
  });
  if (options?.resourcePermissions && options.manaSourcePolicy !== "BoundManaSourcePolicy@3")
    throw new Error("D-14 permissions require explicit source policy @3");
  const permissionModes = options?.resourcePermissions ? projectResourceAccessModes(basic) : [];
  const facts = new Map(basic.cardFacts.map((fact) => [fact.oracleId, fact]));
  if (facts.size !== basic.cardFacts.length) throw new Error("Duplicate D-14 card fact identity");
  const turns = [...(request.turns ?? D14_WINDOW_POLICY.turns)].sort((a, b) => a - b);
  if (
    !turns.length ||
    new Set(turns).size !== turns.length ||
    turns.some((turn) => !Number.isInteger(turn) || turn < 1 || turn > 10)
  ) {
    throw new Error("Invalid D-14 window horizons");
  }
  const openingDraws = request.openingDraws ?? D14_WINDOW_POLICY.openingDraws;
  if (!Number.isInteger(openingDraws) || openingDraws < 0 || openingDraws > 7)
    throw new Error("Invalid D-14 opening observation count");
  const cards = basic.cardFacts.flatMap((fact) => {
    if (!Number.isSafeInteger(fact.quantity) || fact.quantity < 1)
      throw new Error("Invalid D-14 physical card quantity");
    return Array.from({ length: fact.quantity }, (_, index) => ({
      physicalId: "deck-copy:" + fact.oracleId + ":" + index,
      oracleId: fact.oracleId,
    }));
  });
  if (cards.length > 100 || !cards.length)
    throw new Error("D-14 population is outside the declared capacity");
  const actionCatalog: PermissionActionCatalog = [];
  const sources: Array<{ physicalId: string; definitionId: string }> = [];
  const manaSources: Array<{ physicalId: string; faceIndex: number }> = [];
  const permissionSources: Array<{ physicalId: string; definitionId: string; locator: string }> =
    [];
  const backgroundReasons: string[] = [];
  const profileIds = new Set<string>();
  for (const card of basic.intrinsicCapabilities.cards) {
    const fact = facts.get(card.oracleId);
    if (
      !fact ||
      profileIds.has(card.oracleId) ||
      card.profile.oracleId !== card.oracleId ||
      hash(card.profile) !== card.profileHash
    ) {
      throw new Error("Invalid D-14 capability binding");
    }
    profileIds.add(card.oracleId);
    for (const [index, ability] of card.profile.abilities.entries()) {
      const pointer = "/abilities/" + index,
        binding = card.abilities.find((binding) => binding.pointer === pointer);
      const face = fact.faces.find((face) => face.faceIndex === ability.origin.faceIndex);
      if (
        !binding ||
        !face ||
        binding.key !== ability.abilityKey ||
        binding.definitionId !==
          "intrinsic:" +
            hash({
              semanticKey: card.semanticKey,
              profileHash: card.profileHash,
              key: binding.key,
              pointer,
            }) ||
        !ability.origin.lineIndexes.length ||
        ability.origin.lineIndexes.some(
          (index) => !face.abilityLines.some((line) => line.lineIndex === index),
        )
      ) {
        throw new Error("Invalid D-14 ability or evidence binding");
      }
      const scope = ability.functionScope;
      if (
        (ability.kind === "static" || ability.kind === "triggered") &&
        scope.kind === "zones" &&
        scope.zones.some((zone) => zone !== "battlefield" && zone !== "stack") &&
        (scope.zones.some((zone) => zone !== "command") || fact.zone === "command")
      ) {
        const optional = options?.recognizeOptionalSelfModes
          ? optionalSelfMode(ability, face)
          : null;
        const reason = optional ?? "unmodeled-background-zone-effect";
        if (!optional) backgroundReasons.push(reason);
        actionCatalog.push({
          useId: "background:" + binding.definitionId,
          oracleId: card.oracleId,
          faceIndex: face.faceIndex,
          definitionId: binding.definitionId,
          kind: "background",
          status: "unsupported",
          selectedForExecution: false,
          reason,
          programHash: null,
        });
      }
      if (ability.kind !== "spell") continue;
      const permissionUses = permissionModes.filter(
        (mode) =>
          mode.oracleId === card.oracleId &&
          mode.definitionId === binding.definitionId &&
          mode.faceIndex === face.faceIndex,
      );
      if (permissionUses.length) {
        for (const mode of permissionUses) {
          const compiled = compileResourceAccessGrantProgram(basic, mode);
          const supported =
            compiled.supported &&
            compiled.program.sourceOwner === "you" &&
            compiled.program.permissionDeadline !== "during-resolution";
          const alreadySelected = permissionSources.some((source) =>
            cards.some(
              (physical) =>
                physical.physicalId === source.physicalId && physical.oracleId === card.oracleId,
            ),
          );
          const selected =
            supported && fact.zone !== "command" && face.faceIndex === 0 && !alreadySelected;
          actionCatalog.push({
            useId: "permission:" + hash([mode.definitionId, mode.locator]),
            oracleId: card.oracleId,
            faceIndex: face.faceIndex,
            definitionId: binding.definitionId,
            kind: "permission",
            status: supported ? "supported" : "unsupported",
            selectedForExecution: selected,
            reason: !compiled.supported
              ? compiled.reason
              : !supported
                ? "permission-owner-or-timing-outside-selected-model"
                : selected
                  ? null
                  : alreadySelected
                    ? "declined-alternate-permission-mode"
                    : "permission-source-region-or-face-not-selected",
            programHash: compiled.supported ? hash(compiled.program) : null,
          });
          if (selected)
            for (const physical of cards.filter((physical) => physical.oracleId === card.oracleId))
              permissionSources.push({
                physicalId: physical.physicalId,
                definitionId: mode.definitionId,
                locator: mode.locator,
              });
        }
        continue;
      }
      const isAccess = ability.instructions.some((instruction) =>
        ["draw", "look", "search", "move-zone"].includes(
          "operation" in instruction
            ? instruction.operation
            : "kind" in instruction
              ? String(instruction.kind)
              : "",
        ),
      );
      if (!isAccess) continue;
      // One hand-cast source per physical card; the compiler binds all clauses on
      // that face. Alternate faces remain explicit rather than simultaneous uses.
      if (
        actionCatalog.some(
          (use) =>
            use.oracleId === card.oracleId &&
            use.kind === "access" &&
            use.faceIndex === face.faceIndex,
        )
      )
        continue;
      const compiled = compileBoundAccessProgram(basic, {
        oracleId: card.oracleId,
        definitionId: binding.definitionId,
      });
      actionCatalog.push({
        useId: "access:" + binding.definitionId,
        oracleId: card.oracleId,
        faceIndex: face.faceIndex,
        definitionId: binding.definitionId,
        kind: "access",
        status: compiled.supported ? "supported" : "unsupported",
        selectedForExecution: compiled.supported && fact.zone !== "command" && face.faceIndex === 0,
        reason: compiled.supported ? null : compiled.reason,
        programHash: compiled.supported ? hash(compiled.program) : null,
      });
      if (compiled.supported && fact.zone !== "command" && face.faceIndex === 0)
        for (const physical of cards.filter((physical) => physical.oracleId === card.oracleId)) {
          sources.push({ physicalId: physical.physicalId, definitionId: binding.definitionId });
        }
    }
    for (const face of fact.faces) {
      const hasMana =
        face.cardTypes.includes("Land") ||
        card.profile.abilities.some(
          (ability) =>
            ability.origin.faceIndex === face.faceIndex &&
            "instructions" in ability &&
            ability.instructions.some(
              (instruction) =>
                ("operation" in instruction
                  ? instruction.operation
                  : "kind" in instruction
                    ? instruction.kind
                    : null) === "add-mana",
            ),
        );
      if (!hasMana) continue;
      const compiled = mana.compile({ oracleId: card.oracleId, faceIndex: face.faceIndex });
      actionCatalog.push({
        useId: "mana-face:" + hash([card.oracleId, face.faceIndex, card.profileHash]),
        oracleId: card.oracleId,
        faceIndex: face.faceIndex,
        definitionId: null,
        kind: "mana",
        status: compiled.supported ? "supported" : "unsupported",
        selectedForExecution: compiled.supported && fact.zone !== "command" && face.faceIndex === 0,
        reason: compiled.supported ? null : compiled.reason,
        programHash: compiled.supported ? hash(compiled.program) : null,
      });
      if (compiled.supported && fact.zone !== "command" && face.faceIndex === 0)
        for (const physical of cards.filter((physical) => physical.oracleId === card.oracleId)) {
          manaSources.push({ physicalId: physical.physicalId, faceIndex: face.faceIndex });
        }
    }
  }
  if ([...facts.keys()].some((id) => !profileIds.has(id)))
    throw new Error("Missing D-14 capability binding");
  actionCatalog.sort((a, b) => a.useId.localeCompare(b.useId));
  const emptyPoints = (accepted: boolean): JointWindowEvaluation["sharedTimeline"] =>
    turns.map((turn) => ({
      turn,
      status: accepted ? "unquantified" : "not-accepted",
      probability: null,
      graphHash: null,
      compilerInputHash: null,
    }));
  const routes: JointWindowEvaluation["routes"] = [];
  const events: Array<{
    eventId: string;
    slots: Array<{ zone: "hand" | "battlefield" | "graveyard" | "command"; physicalIds: string[] }>;
    manaCosts: string[];
  }> = [];
  const seenPaths = new Set<string>();
  for (const path of ledger.finalPlan.paths) {
    if (seenPaths.has(path.claimId)) throw new Error("Duplicate D-14 accepted plan identity");
    seenPaths.add(path.claimId);
    const reasons = [...new Set(backgroundReasons)],
      accepted = path.verdict === "accepted";
    if (path.manaThreshold === null) reasons.push("missing-declared-budget");
    if (path.commanderDependence !== "independent")
      reasons.push("commander-casting-and-startup-not-modeled");
    if (!path.keySlotOracleIds.length) reasons.push("missing-explicit-plan-slots");
    if (path.requiredZones.length !== 1 || !["hand", "H"].includes(path.requiredZones[0]))
      reasons.push("slot-specific-zone-and-transition-not-modeled");
    for (const id of [...path.keySlotOracleIds, ...path.evidenceOracleIds])
      if (!facts.has(id)) throw new Error("D-14 plan references an unbound Oracle");
    if (path.keySlotOracleIds.some((id) => facts.get(id)!.zone === "command"))
      reasons.push("command-zone-slot-is-not-a-hand-card");
    if (path.keySlotOracleIds.length > 8) throw new Error("D-14 plan slot budget exceeded");
    const eventId = "plan:" + path.claimId;
    routes.push({
      routeId: path.claimId,
      eventId,
      targetKind: "plan-path",
      rulesVerdict: path.verdict,
      requirementHash: hash({
        claimId: path.claimId,
        verdict: path.verdict,
        keySlotOracleIds: path.keySlotOracleIds,
        requiredZones: path.requiredZones,
        commanderDependence: path.commanderDependence,
        manaThreshold: path.manaThreshold,
      }),
      declaredBudget: path.manaThreshold,
      executionStatus: "not-modeled",
      executionProbability: null,
      reasonCodes: [...new Set(reasons)].sort(),
      windows: emptyPoints(accepted),
    });
    if (accepted && !reasons.length)
      events.push({
        eventId,
        slots: path.keySlotOracleIds.map((oracleId) => ({
          zone: "hand",
          physicalIds: cards
            .filter((card) => card.oracleId === oracleId)
            .map((card) => card.physicalId),
        })),
        manaCosts: ["{" + path.manaThreshold + "}"],
      });
  }
  // Accepted combo semantics remain useful qualitative facts. Until their
  // region/payment/step program is expressible, do not invent a numeric route.
  const comboId = (status: Ledger["comboStatuses"][number]) =>
    status.routeId ?? "unrouted-candidate:" + status.candidateId;
  for (const routeId of [...new Set(ledger.comboStatuses.map(comboId))].sort()) {
    const statuses = ledger.comboStatuses.filter((status) => comboId(status) === routeId);
    for (const status of statuses)
      if (status.components.some((id) => !facts.has(id)))
        throw new Error("D-14 combo references an unbound Oracle");
    const verdict = statuses.some((status) => status.finalVerdict === "accepted")
      ? "accepted"
      : statuses.every((status) => status.finalVerdict === "rejected")
        ? "rejected"
        : "unresolved";
    routes.push({
      routeId,
      eventId: "combo:" + routeId,
      targetKind: "combo-route",
      rulesVerdict: verdict,
      requirementHash: hash(statuses),
      declaredBudget: null,
      executionStatus: "not-modeled",
      executionProbability: null,
      reasonCodes: ["combo-region-payment-and-step-program-not-modeled"],
      windows: emptyPoints(verdict === "accepted"),
    });
  }
  if (events.length > 8) throw new Error("D-14 shared event budget exceeded");
  return {
    basic,
    ledger,
    rules,
    facts,
    cards,
    turns,
    openingDraws,
    actionCatalog,
    sources,
    manaSources,
    permissionSources,
    backgroundReasons,
    routes,
    events,
    emptyPoints,
  };
}

export function evaluateD14Windows(
  request: D14WindowRequest,
  reader: CompactArtifactReader,
): JointWindowEvaluation {
  const {
    basic,
    ledger,
    rules,
    facts,
    cards,
    turns,
    openingDraws,
    actionCatalog,
    sources,
    manaSources,
    routes,
    events,
    emptyPoints,
  } = prepareD14Windows(request, reader);
  let sharedTimeline = emptyPoints(routes.some((route) => route.rulesVerdict === "accepted"));
  const calculationResults: JointWindowEvaluation["calculationResults"] = [];
  if (events.length) {
    sharedTimeline = turns.map((turn) => {
      const result = analyzeSourceBoundTurnAccess(
        basic,
        {
          schemaVersion: "SourceBoundTurnAccessModel@1",
          knownTopCount: 0,
          naturalDraws: openingDraws,
          state: {
            cards,
            hand: [],
            library: cards
              .filter((card) => facts.get(card.oracleId)!.zone !== "command")
              .map((card) => card.physicalId),
            command: cards
              .filter((card) => facts.get(card.oracleId)!.zone === "command")
              .map((card) => card.physicalId),
            battlefield: [],
            graveyard: [],
            exile: [],
            knownPhysicalIds: [],
            phase: "main",
            life: 40,
            mana: { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 },
          },
          turnWindow: { byTurn: turn, drawRule: "multiplayer" },
          manaSources,
          sources,
          events,
          objectiveEventIds: events.map((event) => event.eventId),
          budget: request.budget ?? D14_WINDOW_POLICY.budget,
        },
        { reader, reference: rules },
      );
      calculationResults.push({ turn, result: sourceBoundTurnCalculationSchema.parse(result) });
      for (const event of events) {
        const route = routes.find((route) => route.eventId === event.eventId)!;
        const probability = result.routeProbabilities.find(
          (row) => row.routeId === event.eventId,
        )!.probability;
        route.windows = route.windows.map((point) =>
          point.turn === turn
            ? {
                turn,
                status: "evaluated",
                probability,
                graphHash: result.graphHash,
                compilerInputHash: result.compilerInputHash,
              }
            : point,
        );
      }
      return {
        turn,
        status: "evaluated" as const,
        probability: result.objectiveProbability,
        graphHash: result.graphHash,
        compilerInputHash: result.compilerInputHash,
      };
    });
  }
  const normalized = {
    snapshotHash: basic.snapshot.contentHash,
    cardFacts: basic.cardFacts,
    profiles: basic.intrinsicCapabilities.cards,
    routes: routes.map(({ windows: _windows, ...route }) => route),
    rules,
    turns,
    openingDraws,
    policy: D14_WINDOW_POLICY,
    budget: request.budget ?? D14_WINDOW_POLICY.budget,
  };
  return jointWindowEvaluationSchema.parse({
    schemaVersion: "JointFeasibilityReport@2",
    nodeVersion: "2.0.0",
    visibility: "internal",
    scope: "accepted-components-and-declared-budget",
    policyVersion: D14_WINDOW_POLICY.version,
    snapshotHash: basic.snapshot.contentHash,
    ledgerHash: hash(ledger),
    inputHash: hash(normalized),
    rules,
    modeledEventIds: events.map((event) => event.eventId),
    actionCatalog,
    routes,
    sharedTimeline,
    calculationResults,
    assumptions: [
      "Unlisted or unsupported optional actions are not executed.",
      "One shuffled library and one shared physical/resource state; only the declared programs execute.",
      "The accepted plan budget is a declared generic budget, not an inferred combo startup cost.",
      "Common-policy component/budget support is not complete route execution, survival or a win probability.",
      "No mulligans, outside continuous effects or opposing actions are modeled; ordinary multiplayer natural draws apply.",
    ],
  });
}
