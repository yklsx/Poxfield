import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import type { BasicAnalysisHandoffV7 } from "../../basic-v2";
import {
  ROLE_EFFECTIVENESS_V6_POLICY,
  DRAW_TRIGGER_OPPORTUNITY_POLICY,
  ROLE_EFFECTIVENESS_V7_POLICY,
} from "../role-effectiveness-policy";
import { ROLE_EFFECTIVENESS_V8_POLICY } from "../role-effectiveness-policy";
import {
  compileBoundPerCardDrawProgram,
  evaluatePerCardDrawReference,
  type BoundPerCardDrawProgram,
} from "./draw-choice-reference";
type Input = Pick<BasicAnalysisHandoffV7, "cardFacts" | "intrinsicCapabilities">;
type Card = Input["intrinsicCapabilities"]["cards"][number];
type Ability = Extract<
  Card["profile"]["abilities"][number],
  { instructions: unknown; queries: unknown; quantities: unknown }
>;
type Mode = {
  oracleId: string;
  faceIndex: number;
  definitionId: string;
  locator: string;
  operation: string;
  cardsIntoHand: number | null;
  firstResolutionHandNet: number | null;
  perResolutionHandNet: number | null;
  selfEntryDraw: boolean;
};
export type DrawTriggerFactors = {
  schemaVersion: "DrawTriggerFactors@1";
  policyVersion: "RoleEffectivenessPolicy@6";
  factorId: string;
  oracleId: string;
  faceIndex: number;
  definitionId: string;
  locator: string;
  profileHash: string;
  sourceInputHash: string;
  evidenceIds: string[];
  scope: "structural-trigger-capacity-not-event-frequency";
  status: "reference-evaluated" | "unquantified";
  reasonCodes: string[];
  assumptions: string[];
  cadence: "own-upkeep" | "each-upkeep" | "opponent-draw" | "opponent-spell" | "other-trigger";
  triggerReferences: Array<{ locator: string; statement: string; kind: string }>;
  conditionReferences: Array<{ locator: string; statement: string }>;
  maximumTriggersPerTurn: number | null;
  standardTurnStepOpportunities: number | null;
  eventOrdinal: number | null;
  ordinalScope: "each-event-player-per-turn" | null;
  unconditionalTriggersPerTurn: null;
  opponentPayment: { canPrevent: true; mana: number | null; conditionLocators: string[] } | null;
  drawOptional: boolean;
  lifeLossPerTrigger: number | null;
  maintenanceObligations: Array<{
    definitionId: string;
    locator: string;
    statement: string;
    evidenceIds: string[];
    quantityReferences: string[];
  }>;
  firstResolutionHandNet: number | null;
  perResolutionHandNet: number | null;
  cadenceFactor: number;
  conditionFactor: number | null;
  lifeFactor: number | null;
  maintenanceFactor: number;
  qualityFactor: number | null;
};
function bind(input: Input, card: Card, ai: number) {
  const ability = card.profile.abilities[ai] as Ability,
    fact = input.cardFacts.find((f) => f.oracleId === card.oracleId),
    binding = card.abilities.find(
      (b) => b.pointer === "/abilities/" + ai && b.key === ability.abilityKey,
    ),
    face = fact?.faces.find((f) => f.faceIndex === ability.origin.faceIndex);
  if (
    !fact ||
    !face ||
    !binding ||
    hash(card.profile) !== card.profileHash ||
    binding.definitionId !==
      "intrinsic:" +
        hash({
          semanticKey: card.semanticKey,
          profileHash: card.profileHash,
          key: binding.key,
          pointer: binding.pointer,
        })
  )
    throw Error("Draw trigger profile/definition binding mismatch");
  const evidenceIds = ability.origin.lineIndexes.map((i) => {
    const line = face.abilityLines.find((l) => l.lineIndex === i);
    if (!line || line.evidence.sourceId !== fact.oracleId || line.evidence.excerpt !== line.text)
      throw Error("Draw trigger source evidence detached");
    return line.evidence.evidenceId;
  });
  if (!evidenceIds.length) throw Error("Draw trigger source evidence missing");
  return { ability, fact, face, binding, evidenceIds };
}
/** Structural role modifiers, not a forecast of event counts, opponent payment
 * choices, source survival, or resolving the trigger. Printed conditions remain
 * attached even when their comparative policy factor is finite. */
export function compileDrawTriggerFactors(
  input: Input,
  modes: readonly Mode[],
): DrawTriggerFactors[] {
  const p = ROLE_EFFECTIVENESS_V6_POLICY.drawTriggers,
    sourceInputHash = hash({
      cardFacts: input.cardFacts,
      intrinsicCapabilities: input.intrinsicCapabilities,
    }),
    result: DrawTriggerFactors[] = [];
  for (const mode of modes) {
    if (mode.operation !== "draw" || mode.selfEntryDraw) continue;
    const card = input.intrinsicCapabilities.cards.find((c) => c.oracleId === mode.oracleId),
      match = /^\/abilities\/(\d+)\/instructions\/(\d+)$/.exec(mode.locator);
    if (!card || !match) throw Error("Draw trigger source missing");
    const ai = Number(match[1]),
      ii = Number(match[2]),
      source = card.profile.abilities[ai];
    if (source.kind !== "triggered" || !("events" in source)) continue;
    const bound = bind(input, card, ai),
      a = bound.ability as Ability & {
        events: Array<{ kind: string; statement: string; queryKeys: string[] }>;
        conditions: Array<{ statement: string }>;
        limit?: { kind: string; count?: number };
      };
    if (
      bound.binding.definitionId !== mode.definitionId ||
      bound.face.faceIndex !== mode.faceIndex ||
      a.instructions[ii]?.operation !== "draw"
    )
      throw Error("Draw trigger instruction binding mismatch");
    const reasons: string[] = [],
      triggerReferences = a.events.map((e, i) => ({
        locator: "/abilities/" + ai + "/events/" + i,
        statement: e.statement,
        kind: e.kind,
      })),
      conditionReferences = a.conditions.map((c, i) => ({
        locator: "/abilities/" + ai + "/conditions/" + i,
        statement: c.statement,
      }));
    const query = (keys: string[]) => a.queries.filter((q) => keys.includes(q.queryKey)),
      ownUpkeep =
        a.events.length === 1 &&
        a.events[0].kind === "step-begins" &&
        /\byour upkeep\b/i.test(a.events[0].statement) &&
        query(a.events[0].queryKeys).some((q) => q.kind === "players" && q.players === "you");
    const eachUpkeep =
        a.events.length === 1 &&
        a.events[0].kind === "step-begins" &&
        /\beach (?:player.s )?upkeep\b/i.test(a.events[0].statement),
      opponentEvent = a.events.some((e) =>
        query(e.queryKeys).some(
          (q) =>
            (q.kind === "players" && ["opponent", "each-opponent"].includes(String(q.players))) ||
            (q.kind === "objects" && q.perspective === "opponent"),
        ),
      );
    const cadence: DrawTriggerFactors["cadence"] = ownUpkeep
      ? "own-upkeep"
      : eachUpkeep
        ? "each-upkeep"
        : opponentEvent && a.events.some((e) => e.kind === "draw")
          ? "opponent-draw"
          : opponentEvent && a.events.some((e) => e.kind === "spell-cast")
            ? "opponent-spell"
            : "other-trigger";
    const ordinalText = a.events.map((e) => e.statement).join(" "),
      hasOrdinal = /\bsecond card each turn\b/i.test(ordinalText),
      eventOrdinal = hasOrdinal ? 2 : null;
    if (
      hasOrdinal &&
      !a.quantities.some((q) => {
        const raw = q as unknown as { kind: string; metric?: string };
        return raw.kind === "game-metric" && raw.metric === "cards-drawn-this-turn";
      })
    )
      reasons.push("unbound-draw-ordinal");
    let maximumTriggersPerTurn: number | null = null;
    if (a.limit && a.limit.kind !== "none-stated") {
      if (a.limit.kind === "once-per-turn") maximumTriggersPerTurn = 1;
      else if (
        a.limit.kind === "per-turn" &&
        Number.isSafeInteger(a.limit.count) &&
        a.limit.count! > 0
      )
        maximumTriggersPerTurn = a.limit.count!;
      else reasons.push("trigger-limit-needs-state");
    }
    const denialConditions = conditionReferences.filter((c) =>
        /\bunless\b.*\bpay(?:s)?\b/i.test(c.statement),
      ),
      denialStatement = [
        ...denialConditions.map((c) => c.statement),
        a.instructions[ii].statement,
      ].join(" "),
      denial = denialConditions.length > 0 && opponentEvent;
    const manaTokens = denial
      ? [...denialStatement.matchAll(/\bpay(?:s)?\s+((?:\{[^}]+\})+)/gi)].map((m) =>
          /^\{\d+\}$/.test(m[1]) ? Number(m[1].slice(1, -1)) : null,
        )
      : [];
    const denialMana =
      denial &&
      manaTokens.length &&
      manaTokens.every((n) => n !== null && Number.isSafeInteger(n) && n === manaTokens[0])
        ? manaTokens[0]
        : null;
    if (denial && denialMana === null) reasons.push("opponent-payment-needs-state");
    const opponentPayment = denial
      ? {
          canPrevent: true as const,
          mana: denialMana,
          conditionLocators: denialConditions.map((c) => c.locator),
        }
      : null;
    let lifeLossPerTrigger: number | null = 0;
    for (const instruction of a.instructions) {
      if (
        instruction.operation !== "lose-life" ||
        !query(instruction.queryKeys).some(
          (q) => q.kind === "players" && ["you", "each-player"].includes(q.players),
        )
      )
        continue;
      const values = a.quantities.filter((q) => instruction.quantityKeys.includes(q.quantityKey));
      if (
        values.length !== 1 ||
        values[0].kind !== "constant" ||
        !Number.isSafeInteger(values[0].value) ||
        values[0].value < 0 ||
        /\bmay\b/i.test(instruction.statement)
      ) {
        lifeLossPerTrigger = null;
        reasons.push("trigger-life-payment-needs-state");
        break;
      }
      lifeLossPerTrigger += values[0].value;
    }
    const maintenanceObligations: DrawTriggerFactors["maintenanceObligations"] = [];
    for (const [bi, other] of card.profile.abilities.entries()) {
      if (
        bi === ai ||
        other.kind !== "triggered" ||
        !("events" in other) ||
        other.origin.faceIndex !== mode.faceIndex ||
        !other.events.some((e) => e.kind === "step-begins" && /\bupkeep\b/i.test(e.statement))
      )
        continue;
      for (const [ji, item] of other.instructions.entries()) {
        const affected = other.queries.filter((q) => item.queryKeys.includes(q.queryKey)),
          ownLife =
            ["pay-life", "lose-life"].includes(item.operation) &&
            affected.some(
              (q) => q.kind === "players" && ["you", "each-player"].includes(String(q.players)),
            ),
          ownSacrifice =
            item.operation === "sacrifice" &&
            affected.some(
              (q) => q.kind === "objects" && (q.selection === "source" || q.perspective === "you"),
            );
        if (!ownLife && !ownSacrifice) continue;
        const b = bind(input, card, bi),
          quantityReferences = item.quantityKeys.map((k) => {
            const index = other.quantities.findIndex((q) => q.quantityKey === k);
            if (index < 0) throw Error("Draw maintenance quantity binding missing");
            return "/abilities/" + bi + "/quantities/" + index;
          });
        maintenanceObligations.push({
          definitionId: b.binding.definitionId,
          locator: "/abilities/" + bi + "/instructions/" + ji,
          statement: item.statement,
          evidenceIds: b.evidenceIds,
          quantityReferences,
        });
      }
    }
    const restrictedEvent = a.events.some((e) =>
      query(e.queryKeys).some(
        (q) =>
          q.kind === "objects" &&
          q.objects.anyOf.some((branch) => branch.allOf.some((pred) => pred.kind === "card-type")),
      ),
    );
    const otherConditions = conditionReferences.some((c) => !denialConditions.includes(c)),
      cadenceFactor =
        ownUpkeep || maximumTriggersPerTurn === 1 ? p.scheduledCapacity : p.openEventCapacity;
    const conditionFactor =
      denial && denialMana === null
        ? null
        : (denial ? denialMana! / (denialMana! + p.denialManaReference) : 1) *
          (otherConditions || cadence === "other-trigger" ? p.setupDependency : 1) *
          (eventOrdinal ? p.ordinalGate : 1) *
          (restrictedEvent ? p.restrictedEvent : 1);
    const lifeFactor =
        lifeLossPerTrigger === null ? null : Math.max(0, 1 - lifeLossPerTrigger / p.lifeReference),
      maintenanceFactor = maintenanceObligations.length ? p.maintenanceDependency : 1;
    if (mode.cardsIntoHand === null || mode.perResolutionHandNet === null)
      reasons.push("draw-hand-result-needs-state");
    const body: Omit<DrawTriggerFactors, "factorId"> = {
      schemaVersion: "DrawTriggerFactors@1",
      policyVersion: "RoleEffectivenessPolicy@6",
      oracleId: mode.oracleId,
      faceIndex: mode.faceIndex,
      definitionId: mode.definitionId,
      locator: mode.locator,
      profileHash: card.profileHash,
      sourceInputHash,
      evidenceIds: [
        ...new Set([...bound.evidenceIds, ...maintenanceObligations.flatMap((o) => o.evidenceIds)]),
      ].sort(),
      scope: "structural-trigger-capacity-not-event-frequency",
      status: reasons.length ? "unquantified" : "reference-evaluated",
      reasonCodes: [...new Set(reasons)].sort(),
      assumptions: [
        "capacity-multipliers-are-heuristic-not-trigger-counts-or-probabilities",
        "source-access-survival-and-other-effects-not-assumed-as-game-facts",
        "first-use-is-a-separate-cast-from-hand-accounting-reference",
        "maintenance-expression-retained-not-an-assumed-free-payment",
      ],
      cadence,
      triggerReferences,
      conditionReferences,
      maximumTriggersPerTurn,
      standardTurnStepOpportunities: ownUpkeep ? 1 : null,
      eventOrdinal,
      ordinalScope: eventOrdinal ? "each-event-player-per-turn" : null,
      unconditionalTriggersPerTurn: null,
      opponentPayment,
      drawOptional: /\bmay draw\b/i.test(a.instructions[ii].statement),
      lifeLossPerTrigger,
      maintenanceObligations,
      firstResolutionHandNet: mode.firstResolutionHandNet,
      perResolutionHandNet: mode.perResolutionHandNet,
      cadenceFactor,
      conditionFactor,
      lifeFactor,
      maintenanceFactor,
      qualityFactor:
        reasons.length || conditionFactor === null || lifeFactor === null
          ? null
          : cadenceFactor * conditionFactor * lifeFactor * maintenanceFactor,
    };
    result.push({ ...body, factorId: "draw-trigger-factors:" + hash(body) });
  }
  return result;
}

export type ScopedDrawTriggerFactors = Omit<DrawTriggerFactors, "schemaVersion"> & {
  schemaVersion: "DrawTriggerFactors@2";
  paymentScope: {
    kind: "whole-trigger" | "selected-mode" | "conditional-choice";
    label: string | null;
    instructionLocators: string[];
    evidenceIds: string[];
    assumptions: string[];
  };
};

/** Versioned rule projection. A modal draw does not pay the other modes' costs.
 * Per-card choices remain unknown until a particular branch is supplied. The
 * original projection is retained for historical producers and replay. */
export function compileDrawTriggerFactorsV2(
  input: Input,
  modes: readonly Mode[],
): ScopedDrawTriggerFactors[] {
  return compileDrawTriggerFactors(input, modes).map((prior) => {
    const card = input.intrinsicCapabilities.cards.find((c) => c.oracleId === prior.oracleId)!;
    const match = /^\/abilities\/(\d+)\/instructions\/(\d+)$/.exec(prior.locator)!;
    const ai = Number(match[1]),
      ii = Number(match[2]),
      bound = bind(input, card, ai),
      a = bound.ability;
    const draw = a.instructions[ii],
      choices = a.instructions.filter((i) => i.operation === "choice");
    const ownLoss = a.instructions.flatMap((instruction, index) =>
      instruction.operation === "lose-life" &&
      a.queries.some(
        (q) =>
          instruction.queryKeys.includes(q.queryKey) &&
          q.kind === "players" &&
          ["you", "each-player"].includes(q.players),
      )
        ? [{ instruction, index }]
        : [],
    );
    let kind: ScopedDrawTriggerFactors["paymentScope"]["kind"] = "whole-trigger",
      label: string | null = null;
    let selected = ownLoss,
      lifeLoss = prior.lifeLossPerTrigger,
      extraReasons: string[] = [];
    let scopeEvidence = [...bound.evidenceIds];
    if (choices.length && ownLoss.length) {
      const prefix = /^([^:]+?) mode:\s*/i.exec(draw.statement);
      const modal = choices.some((i) => /\bchoose\b[^.]*\bmodes?\b/i.test(i.statement));
      if (modal && prefix) {
        kind = "selected-mode";
        label = prefix[1].trim();
        const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const printed = new RegExp("^(?:•\\s*)?" + escaped + "\\s*(?:—|:|-)\\s*", "i");
        const lines = bound.face.abilityLines.filter(
          (l) => a.origin.lineIndexes.includes(l.lineIndex) && printed.test(l.text),
        );
        if (lines.length !== 1) {
          lifeLoss = null;
          extraReasons.push("unbound-draw-payment-mode");
        } else {
          scopeEvidence = lines.map((l) => l.evidence.evidenceId);
          selected = ownLoss.filter(({ instruction }) =>
            new RegExp("^" + escaped + " mode:\\s*", "i").test(instruction.statement),
          );
          if (
            ownLoss.some(({ instruction }) => !/^([^:]+?) mode:\s*/i.test(instruction.statement))
          ) {
            lifeLoss = null;
            extraReasons.push("unbound-draw-payment-mode");
          } else lifeLoss = 0;
          for (const { instruction } of selected) {
            const amounts = a.quantities.filter((q) =>
              instruction.quantityKeys.includes(q.quantityKey),
            );
            if (
              lifeLoss === null ||
              amounts.length !== 1 ||
              amounts[0].kind !== "constant" ||
              !Number.isSafeInteger(amounts[0].value) ||
              amounts[0].value < 0 ||
              /\bmay\b|\bfor each\b/i.test(instruction.statement)
            ) {
              lifeLoss = null;
              extraReasons.push("trigger-life-payment-needs-state");
              break;
            }
            lifeLoss += amounts[0].value;
          }
        }
      } else {
        kind = "conditional-choice";
        lifeLoss = null;
        extraReasons.push("conditional-life-choice-needs-state");
      }
    }
    const reasonCodes = [...new Set([...prior.reasonCodes, ...extraReasons])].sort();
    const lifeFactor =
      lifeLoss === null
        ? null
        : Math.max(0, 1 - lifeLoss / ROLE_EFFECTIVENESS_V6_POLICY.drawTriggers.lifeReference);
    const { factorId: _priorId, ...rest } = prior;
    const body: Omit<ScopedDrawTriggerFactors, "factorId"> = {
      ...rest,
      schemaVersion: "DrawTriggerFactors@2",
      lifeLossPerTrigger: lifeLoss,
      lifeFactor,
      reasonCodes,
      status: reasonCodes.length ? "unquantified" : "reference-evaluated",
      qualityFactor:
        reasonCodes.length || lifeFactor === null || prior.conditionFactor === null
          ? null
          : prior.cadenceFactor * prior.conditionFactor * lifeFactor * prior.maintenanceFactor,
      paymentScope: {
        kind,
        label,
        instructionLocators: selected.map(
          ({ index }) => "/abilities/" + ai + "/instructions/" + index,
        ),
        evidenceIds: scopeEvidence,
        assumptions: [
          "only-the-declared-draw-mode-is-selected",
          "other-optional-modes-and-benefits-are-not-assumed",
          "no-per-card-choice-or-attachment-state-is-invented",
        ],
      },
    };
    return { ...body, factorId: "draw-trigger-factors:" + hash(body) };
  });
}

type OpportunityKind =
  | "scheduled"
  | "opponent-spell"
  | "opponent-zone-spell"
  | "opponent-card"
  | "opponent-nth-card"
  | "other-conditional";
export type OpportunityDrawTriggerFactors = Omit<
  ScopedDrawTriggerFactors,
  "schemaVersion" | "policyVersion"
> & {
  schemaVersion: "DrawTriggerFactors@3";
  policyVersion: "RoleEffectivenessPolicy@7";
  opportunityReference: {
    policyVersion: typeof DRAW_TRIGGER_OPPORTUNITY_POLICY.version;
    policyHash: string;
    kind: OpportunityKind;
    selectedProfile: "standard";
    observedEvents: null;
    scope: typeof DRAW_TRIGGER_OPPORTUNITY_POLICY.scope;
    scenarios: Array<{ profile: "quiet" | "standard" | "spell-heavy"; factor: number }>;
    ordinalDiscountOwner: "opportunity-class";
    deploymentDiscountOwner: "existing-role-cost-curve";
  };
};
/** Source facts and payment scopes are shared with V2. The new reference
 * distinguishes recurring actions from ordinal events without claiming counts. */
export function compileDrawTriggerFactorsV3(
  input: Input,
  modes: readonly Mode[],
): OpportunityDrawTriggerFactors[] {
  return compileDrawTriggerFactorsV2(input, modes).map((prior) => {
    const card = input.intrinsicCapabilities.cards.find((c) => c.oracleId === prior.oracleId)!,
      ai = Number(prior.locator.split("/")[2]),
      bound = bind(input, card, ai),
      sourceText = bound.ability.origin.lineIndexes
        .map((index) => bound.face.abilityLines.find((line) => line.lineIndex === index)!.text)
        .join(" ");
    const nonhandSpell =
      prior.cadence === "opponent-spell" &&
      /\bfrom (?:anywhere other than (?:their|that player's|an opponent's) hand|(?:(?:their|the|a|your) )?(?:graveyard|exile|command zone|library))\b/i.test(
        sourceText,
      );
    const kind: OpportunityKind =
      prior.cadence === "own-upkeep" || prior.maximumTriggersPerTurn === 1
        ? "scheduled"
        : prior.cadence === "opponent-spell"
          ? nonhandSpell
            ? "opponent-zone-spell"
            : "opponent-spell"
          : prior.cadence === "opponent-draw"
            ? prior.eventOrdinal
              ? "opponent-nth-card"
              : "opponent-card"
            : "other-conditional";
    const p = DRAW_TRIGGER_OPPORTUNITY_POLICY,
      scenarios = p.profiles.map((profile) => ({
        profile: profile.profile,
        factor:
          kind === "scheduled"
            ? p.scheduled
            : kind === "opponent-spell"
              ? profile.opponentSpell
              : kind === "opponent-zone-spell"
                ? profile.opponentZoneSpell
                : kind === "opponent-card"
                  ? profile.opponentCard
                  : kind === "opponent-nth-card"
                    ? profile.opponentNthCard
                    : p.otherConditional,
      })),
      cadenceFactor = scenarios.find((s) => s.profile === p.selectedProfile)!.factor;
    const conditionFactor =
        prior.conditionFactor === null
          ? null
          : prior.conditionFactor /
            (prior.eventOrdinal ? ROLE_EFFECTIVENESS_V6_POLICY.drawTriggers.ordinalGate : 1),
      qualityFactor =
        prior.status === "unquantified" || conditionFactor === null || prior.lifeFactor === null
          ? null
          : cadenceFactor * conditionFactor * prior.lifeFactor * prior.maintenanceFactor;
    const { factorId: _old, ...source } = prior,
      body: Omit<OpportunityDrawTriggerFactors, "factorId"> = {
        ...source,
        schemaVersion: "DrawTriggerFactors@3",
        policyVersion: ROLE_EFFECTIVENESS_V7_POLICY.version,
        cadenceFactor,
        conditionFactor,
        qualityFactor,
        assumptions: [
          ...prior.assumptions,
          "activity-references-are-comparative-units-not-event-counts",
          "ordinal-gate-is-accounted-once-in-opportunity-class",
          "higher-spell-activity-does-not-follow-from-this-decks-score",
        ],
        opportunityReference: {
          policyVersion: p.version,
          policyHash: hash(p),
          kind,
          selectedProfile: p.selectedProfile,
          observedEvents: null,
          scope: p.scope,
          scenarios,
          ordinalDiscountOwner: "opportunity-class",
          deploymentDiscountOwner: "existing-role-cost-curve",
        },
      };
    return { ...body, factorId: "draw-trigger-factors:" + hash(body) };
  });
}

export type ChoiceDrawTriggerFactors = Omit<
  OpportunityDrawTriggerFactors,
  "schemaVersion" | "policyVersion" | "cadence"
> & {
  schemaVersion: "DrawTriggerFactors@4";
  policyVersion: "RoleEffectivenessPolicy@8";
  cadence:
    OpportunityDrawTriggerFactors["cadence"] | "own-draw-step" | "own-first-main" | "own-end-step";
  scheduledStepReference: {
    step: "upkeep" | "draw-step" | "first-main" | "end-step";
    opportunities: 1;
    hardPerTurnLimit: false;
    naturalDrawBeforeResolution: boolean;
  } | null;
  perCardChoiceReference:
    (ReturnType<typeof evaluatePerCardDrawReference> & { program: BoundPerCardDrawProgram }) | null;
};
export function compileDrawTriggerFactorsV4(
  input: Input,
  modes: readonly Mode[],
): ChoiceDrawTriggerFactors[] {
  return compileDrawTriggerFactorsV3(input, modes).map((prior) => {
    const card = input.intrinsicCapabilities.cards.find((c) => c.oracleId === prior.oracleId)!,
      ai = Number(prior.locator.split("/")[2]),
      bound = bind(input, card, ai),
      a = bound.ability as Ability & {
        events: Array<{ kind: string; statement: string; queryKeys: string[] }>;
        conditions: Array<{ kind: string; statement: string }>;
      };
    const rawText = bound.ability.origin.lineIndexes
        .map((i) => bound.face.abilityLines.find((l) => l.lineIndex === i)!.text)
        .join(" "),
      event =
        a.events.length === 1 &&
        ["step-begins", "phase-begins"].includes(a.events[0].kind) &&
        a.queries.some(
          (q) =>
            a.events[0].queryKeys.includes(q.queryKey) &&
            q.kind === "players" &&
            q.players === "you",
        )
          ? a.events[0]
          : null;
    const agrees = (pattern: RegExp) =>
      event !== null && pattern.test(event.statement) && pattern.test(rawText);
    const step = agrees(/At the beginning of your upkeep\b/i)
      ? "upkeep"
      : agrees(/At the beginning of your draw step\b/i)
        ? "draw-step"
        : agrees(/At the beginning of your (?:first main|precombat main) phase\b/i)
          ? "first-main"
          : agrees(/At the beginning of your end step\b/i)
            ? "end-step"
            : null;
    const compiled = compileBoundPerCardDrawProgram(input, {
        oracleId: prior.oracleId,
        definitionId: prior.definitionId,
      }),
      p = ROLE_EFFECTIVENESS_V8_POLICY.drawChoiceReferences,
      perCardChoiceReference = compiled.supported
        ? {
            ...evaluatePerCardDrawReference(compiled.program, {
              availableLife: p.availableLife,
              ownTurnUses: p.ownTurnUses,
              lifeReference: p.lifeReference,
            }),
            program: compiled.program,
          }
        : null;
    const purelyDeclaredChoice =
      a.conditions.length === 0 ||
      Boolean(perCardChoiceReference) ||
      (prior.paymentScope.kind === "selected-mode" &&
        a.conditions.every(
          (c) =>
            c.kind === "resolution" &&
            /^Modes are chosen when this triggered ability is put on the stack\b/i.test(
              c.statement,
            ),
        ));
    const cadence =
        step === "draw-step"
          ? "own-draw-step"
          : step === "first-main"
            ? "own-first-main"
            : step === "end-step"
              ? "own-end-step"
              : prior.cadence,
      cadenceFactor = step ? DRAW_TRIGGER_OPPORTUNITY_POLICY.scheduled : prior.cadenceFactor;
    const conditionFactor = perCardChoiceReference
      ? 1
      : step &&
          prior.cadence === "other-trigger" &&
          purelyDeclaredChoice &&
          prior.conditionFactor !== null
        ? prior.conditionFactor / ROLE_EFFECTIVENESS_V6_POLICY.drawTriggers.setupDependency
        : prior.conditionFactor;
    const lifeFactor = perCardChoiceReference
        ? perCardChoiceReference.selected.meanLifeFactor
        : prior.lifeFactor,
      perResolutionHandNet = perCardChoiceReference
        ? perCardChoiceReference.selected.keptCards
        : prior.perResolutionHandNet;
    const reasonCodes = perCardChoiceReference
        ? prior.reasonCodes.filter(
            (r) =>
              ![
                "conditional-life-choice-needs-state",
                "draw-hand-result-needs-state",
                "trigger-life-payment-needs-state",
              ].includes(r),
          )
        : prior.reasonCodes,
      qualityFactor =
        reasonCodes.length || conditionFactor === null || lifeFactor === null
          ? null
          : cadenceFactor * conditionFactor * lifeFactor * prior.maintenanceFactor;
    const { factorId: _old, ...source } = prior,
      body: Omit<ChoiceDrawTriggerFactors, "factorId"> = {
        ...source,
        schemaVersion: "DrawTriggerFactors@4",
        policyVersion: ROLE_EFFECTIVENESS_V8_POLICY.version,
        cadence,
        cadenceFactor,
        conditionFactor,
        lifeFactor,
        perResolutionHandNet,
        firstResolutionHandNet: perCardChoiceReference
          ? perResolutionHandNet! - 1
          : prior.firstResolutionHandNet,
        lifeLossPerTrigger: perCardChoiceReference
          ? perCardChoiceReference.selected.lifePerUse
          : prior.lifeLossPerTrigger,
        status: reasonCodes.length ? "unquantified" : "reference-evaluated",
        reasonCodes,
        qualityFactor,
        standardTurnStepOpportunities: step ? 1 : prior.standardTurnStepOpportunities,
        scheduledStepReference: step
          ? {
              step,
              opportunities: 1,
              hardPerTurnLimit: false,
              naturalDrawBeforeResolution: step === "draw-step",
            }
          : null,
        perCardChoiceReference,
        opportunityReference: step
          ? {
              ...prior.opportunityReference,
              kind: "scheduled",
              scenarios: prior.opportunityReference.scenarios.map((s) => ({
                ...s,
                factor: DRAW_TRIGGER_OPPORTUNITY_POLICY.scheduled,
              })),
            }
          : prior.opportunityReference,
        assumptions: [
          ...prior.assumptions,
          ...(step ? ["ordinary-own-step-reference-is-not-a-hard-per-turn-trigger-limit"] : []),
          ...(perCardChoiceReference
            ? [
                "natural-draw-precedes-this-draw-step-trigger-resolution",
                "per-card-payment-and-return-branches-are-exclusive",
                "repeated-life-budget-reuses-the-existing-draw-scaling-reference",
                "no-draw-replacement-or-other-life-effects-are-inferred",
              ]
            : []),
        ],
      };
    return { ...body, factorId: "draw-trigger-factors:" + hash(body) };
  });
}
