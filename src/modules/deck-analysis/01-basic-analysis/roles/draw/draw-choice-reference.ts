import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import type { BasicAnalysisHandoffV7 } from "../../basic-v2";
import { v16AbilitySchema } from "@/modules/data-foundation/semantics/rule-declarations-v16";
type Input = Pick<BasicAnalysisHandoffV7, "cardFacts"> & {
  intrinsicCapabilities: Pick<BasicAnalysisHandoffV7["intrinsicCapabilities"], "cards">;
};
type Ref = { oracleId: string; definitionId: string };
export const PER_CARD_DRAW_CHOICE_POLICY = Object.freeze({
  version: "PerCardDrawChoicePolicy@1",
  scope: "declared-unmodified-own-draw-step",
  eligibility: "in-hand-and-actually-drawn-this-turn-including-prior-natural-draw",
  optionalDraw: "declining-does-not-choose-or-pay",
  payment: "per-chosen-card-pay-or-return-without-other-life-effects",
  stateActions: "evaluate-failed-draw-and-zero-life-after-finishing-resolution",
  reference: "explicit-branches-not-observed-player-decisions",
  rulesVersion: "comprehensive-rules-2026-09-25",
  rulesSha256: "8d860e451f20f38865b725b42d82feb714c725373dd8f3b32b8652b3eeb070ca",
});
export type BoundPerCardDrawProgram = {
  schemaVersion: "BoundPerCardDrawProgram@1";
  policyVersion: typeof PER_CARD_DRAW_CHOICE_POLICY.version;
  programHash: string;
  sourceHash: string;
  source: Ref & { profileHash: string; faceIndex: number; locator: string };
  additionalDraws: number;
  chosenCards: number;
  lifePerKeptCard: number;
  trigger: { step: "draw-step"; controller: "you"; naturalDrawBeforeResolution: true };
  instructionLocators: string[];
  evidenceIds: string[];
  rules: string[];
  rulesSha256: string;
};
class UnsupportedChoice extends Error {}
function need(condition: unknown, message: string): asserts condition {
  if (!condition) throw new UnsupportedChoice(message);
}
const amounts: Record<string, number> = {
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
const number = (text: string) => (/^\d+$/.test(text) ? Number(text) : amounts[text.toLowerCase()]);
export function compileBoundPerCardDrawProgram(
  input: Input,
  ref: Ref,
): { supported: true; program: BoundPerCardDrawProgram } | { supported: false; reason: string } {
  const fact = input.cardFacts.find((f) => f.oracleId === ref.oracleId),
    card = input.intrinsicCapabilities.cards.find((c) => c.oracleId === ref.oracleId),
    binding = card?.abilities.find((b) => b.definitionId === ref.definitionId),
    index = binding ? Number(binding.pointer.split("/")[2]) : -1,
    raw = card?.profile.abilities[index];
  if (
    !fact ||
    !card ||
    !binding ||
    !raw ||
    card.profile.oracleId !== fact.oracleId ||
    hash(card.profile) !== card.profileHash ||
    binding.key !== raw.abilityKey ||
    binding.definitionId !==
      "intrinsic:" +
        hash({
          semanticKey: card.semanticKey,
          profileHash: card.profileHash,
          key: binding.key,
          pointer: binding.pointer,
        })
  )
    throw Error("Per-card draw binding mismatch");
  const face = fact.faces.find((f) => f.faceIndex === raw.origin.faceIndex);
  if (!face) throw Error("Missing per-card source face");
  const lines = raw.origin.lineIndexes.map((index) => {
    const line = face.abilityLines.find((l) => l.lineIndex === index);
    if (!line || line.evidence.sourceId !== fact.oracleId || line.evidence.excerpt !== line.text)
      throw Error("Per-card draw evidence binding mismatch");
    return line;
  });
  try {
    need(
      card.profile.abilities.length === 1 &&
        fact.faces.length === 1 &&
        face.abilityLines.length === 1 &&
        lines.length === 1 &&
        (!("ruleProcedures" in card.profile) || card.profile.ruleProcedures.length === 0) &&
        card.profile.unmodeledLines.length === 0 &&
        face.oracleText?.trim() === lines[0].text,
      "Extra source clauses require their own draw-choice program",
    );
    const parsed = v16AbilitySchema.safeParse(raw);
    need(
      parsed.success && parsed.data.kind === "triggered",
      "Per-card draw requires supported triggered declarations",
    );
    const a = parsed.data;
    const text = lines[0].text.trim(),
      match =
        /^At the beginning of your draw step, you may draw (\d+|\w+) additional cards?\. If you do, choose (\d+|\w+) cards? in your hand drawn this turn\. For each of those cards, pay (\d+) life or put the card on top of your library\.$/i.exec(
          text,
        );
    need(match, "No complete optional per-card draw and return clause");
    const additionalDraws = number(match[1]),
      chosenCards = number(match[2]),
      lifePerKeptCard = number(match[3]);
    need(
      Number.isSafeInteger(additionalDraws) &&
        additionalDraws > 0 &&
        additionalDraws <= 100 &&
        additionalDraws === chosenCards &&
        Number.isSafeInteger(lifePerKeptCard) &&
        lifePerKeptCard >= 0,
      "Per-card quantities need a bounded equal draw/choice expression",
    );
    need(
      a.events.length === 1 &&
        a.events[0].kind === "step-begins" &&
        /^At the beginning of your draw step$/i.test(a.events[0].statement) &&
        a.queries.some(
          (q) =>
            a.events[0].queryKeys.includes(q.queryKey) &&
            q.kind === "players" &&
            q.players === "you",
        ),
      "Trigger is not the bound own draw step",
    );
    need(
      a.functionScope.kind === "zones" &&
        a.functionScope.zones.length === 1 &&
        a.functionScope.zones[0] === "battlefield" &&
        a.limit.kind === "none-stated",
      "A different active zone or trigger limit needs a separate scenario",
    );
    need(
      a.instructions.length === 4 &&
        a.instructions.map((i) => i.operation).join(",") === "draw,choice,lose-life,move-zone",
      "Per-card resolution has additional or reordered instructions",
    );
    const [draw, choice, pay, move] = a.instructions,
      player = a.queries.filter((q) => q.kind === "players" && q.players === "you"),
      hand = a.queries.filter(
        (q) =>
          q.kind === "objects" &&
          q.location.kind === "zone" &&
          q.location.zone === "hand" &&
          q.perspective === "you" &&
          q.relation === "owned-by" &&
          q.selection === "chosen" &&
          /\bcards? in your hand drawn this turn\b/i.test(q.qualifier ?? "") &&
          q.objects.anyOf.length === 1 &&
          q.objects.anyOf[0].allOf.length === 1 &&
          q.objects.anyOf[0].allOf[0].kind === "object-kind" &&
          q.objects.anyOf[0].allOf[0].value === "card",
      );
    need(
      player.length === 1 &&
        hand.length === 1 &&
        draw.queryKeys.length === 1 &&
        draw.queryKeys[0] === player[0].queryKey &&
        pay.queryKeys.length === 1 &&
        pay.queryKeys[0] === player[0].queryKey &&
        move.queryKeys.length === 1 &&
        move.queryKeys[0] === hand[0].queryKey &&
        choice.queryKeys.includes(player[0].queryKey) &&
        choice.queryKeys.includes(hand[0].queryKey),
      "Per-card beneficiary or eligible hand selector is not complete",
    );
    const constant = (keys: string[], n: number) =>
      a.quantities.some(
        (q) => keys.includes(q.quantityKey) && q.kind === "constant" && q.value === n,
      );
    need(
      constant(draw.quantityKeys, additionalDraws) &&
        constant(choice.quantityKeys, chosenCards) &&
        constant(choice.quantityKeys, lifePerKeptCard) &&
        constant(pay.quantityKeys, lifePerKeptCard) &&
        constant(move.quantityKeys, chosenCards),
      "Per-card declared quantities differ from the source",
    );
    need(
      a.quantities.some(
        (q) =>
          choice.quantityKeys.includes(q.quantityKey) &&
          q.kind === "game-metric" &&
          q.metric === "cards-drawn-this-turn" &&
          q.player === "you",
      ),
      "Actual drawn-this-turn eligibility is not bound",
    );
    need(
      a.conditions.length === 1 &&
        a.conditions[0].kind === "resolution" &&
        /\bif you do\b/i.test(a.conditions[0].statement) &&
        /\bpay \d+ life or put it on top of your library\b/i.test(a.conditions[0].statement),
      "Per-card optional continuation has extra conditions",
    );
    const drawText = /^You may draw (\w+) additional cards?\.$/i.exec(draw.statement),
      choiceText = /\bchoose (\w+) cards? in your hand drawn this turn\b/i.exec(choice.statement);
    need(
      drawText &&
        number(drawText[1]) === additionalDraws &&
        choiceText &&
        number(choiceText[1]) === chosenCards &&
        new RegExp(
          "^For each chosen card for which you pay " +
            lifePerKeptCard +
            " life, pay " +
            lifePerKeptCard +
            " life\\.$",
          "i",
        ).test(pay.statement) &&
        new RegExp(
          "^For each chosen card for which you do not pay " +
            lifePerKeptCard +
            " life, put that card on top of your library\\.$",
          "i",
        ).test(move.statement),
      "Per-card operations do not match the payment and return branches",
    );
    const body: Omit<BoundPerCardDrawProgram, "programHash"> = {
      schemaVersion: "BoundPerCardDrawProgram@1",
      policyVersion: PER_CARD_DRAW_CHOICE_POLICY.version,
      sourceHash: hash({
        fact,
        profileHash: card.profileHash,
        semanticKey: card.semanticKey,
        policy: PER_CARD_DRAW_CHOICE_POLICY,
      }),
      source: {
        ...ref,
        profileHash: card.profileHash,
        faceIndex: face.faceIndex,
        locator: "/abilities/" + index + "/instructions/0",
      },
      additionalDraws,
      chosenCards,
      lifePerKeptCard,
      trigger: { step: "draw-step", controller: "you", naturalDrawBeforeResolution: true },
      instructionLocators: a.instructions.map(
        (_, i) => "/abilities/" + index + "/instructions/" + i,
      ),
      evidenceIds: lines.map((l) => l.evidence.evidenceId),
      rules: ["119.4", "121.2", "504.1", "608.2c", "608.2d"],
      rulesSha256: PER_CARD_DRAW_CHOICE_POLICY.rulesSha256,
    };
    return { supported: true, program: { ...body, programHash: hash(body) } };
  } catch (error) {
    if (error instanceof UnsupportedChoice) return { supported: false, reason: error.message };
    throw error;
  }
}
export type PerCardDrawState = {
  life: number;
  hand: string[];
  library: string[];
  drawnThisTurn: string[];
  knownTop: string[];
  scope: "declared-unmodified-own-draw-step";
};
export type PerCardDrawChoice = {
  draw: boolean;
  cards: Array<{ physicalId: string; action: "pay-life" | "return-top" }>;
};
export function resolveBoundPerCardDrawChoice(
  input: Input,
  program: BoundPerCardDrawProgram,
  initial: PerCardDrawState,
  choice: PerCardDrawChoice,
) {
  const compiled = compileBoundPerCardDrawProgram(input, program.source);
  if (!compiled.supported || hash(compiled.program) !== hash(program))
    throw Error("Detached per-card draw program");
  const valid = (values: unknown): values is string[] =>
    Array.isArray(values) &&
    values.every((v) => typeof v === "string" && v.length > 0) &&
    new Set(values).size === values.length;
  if (
    initial.scope !== "declared-unmodified-own-draw-step" ||
    !Number.isSafeInteger(initial.life) ||
    initial.life < 0 ||
    ![initial.hand, initial.library, initial.drawnThisTurn, initial.knownTop].every(valid) ||
    new Set([...initial.hand, ...initial.library]).size !==
      initial.hand.length + initial.library.length ||
    initial.knownTop.length > initial.library.length ||
    initial.knownTop.some((id, i) => initial.library[i] !== id)
  )
    throw Error("Invalid actual draw-choice state or observations");
  if (typeof choice.draw !== "boolean" || !Array.isArray(choice.cards))
    throw Error("Missing explicit optional draw branch");
  const state = structuredClone(initial),
    before = state.hand.length;
  let lifePaid = 0,
    failedDraw = false;
  const returnedCards: string[] = [];
  if (choice.draw) {
    const count = Math.min(program.additionalDraws, state.library.length);
    if (state.knownTop.length < count)
      throw Error("Draw resolution requires actual top observations");
    const drawn = state.library.splice(0, count);
    state.knownTop.splice(0, count);
    state.hand.push(...drawn);
    state.drawnThisTurn = [...new Set([...state.drawnThisTurn, ...drawn])];
    failedDraw = count < program.additionalDraws;
    const eligible = state.hand.filter((id) => state.drawnThisTurn.includes(id));
    if (
      choice.cards.length !== Math.min(program.chosenCards, eligible.length) ||
      new Set(choice.cards.map((c) => c.physicalId)).size !== choice.cards.length ||
      choice.cards.some(
        (c) => !eligible.includes(c.physicalId) || !["pay-life", "return-top"].includes(c.action),
      )
    )
      throw Error("Choice must contain distinct eligible cards actually drawn this turn");
    for (const card of choice.cards) {
      if (card.action === "pay-life") {
        if (state.life < program.lifePerKeptCard)
          throw Error("Cannot pay more life than currently available");
        state.life -= program.lifePerKeptCard;
        lifePaid += program.lifePerKeptCard;
      } else {
        state.hand = state.hand.filter((id) => id !== card.physicalId);
        state.library.unshift(card.physicalId);
        state.knownTop.unshift(card.physicalId);
        returnedCards.push(card.physicalId);
      }
    }
  } else if (choice.cards.length) throw Error("Declined draw has no card choices or payment");
  const result = {
    schemaVersion: "BoundPerCardDrawResolution@1" as const,
    visibility: "internal" as const,
    programHash: program.programHash,
    inputHash: hash({ programHash: program.programHash, initial, choice }),
    state,
    lifePaid,
    returnedCards,
    handNet: state.hand.length - before,
    lostAfterResolution: failedDraw || state.life === 0,
  };
  return { ...result, resolutionHash: hash(result) };
}
export function evaluatePerCardDrawReference(
  program: BoundPerCardDrawProgram,
  reference: { availableLife: number; ownTurnUses: number; lifeReference: number },
) {
  const { programHash, ...bound } = program;
  if (hash(bound) !== programHash) throw Error("Detached per-card reference program");
  if (
    !Number.isSafeInteger(reference.availableLife) ||
    reference.availableLife <= 0 ||
    !Number.isSafeInteger(reference.ownTurnUses) ||
    reference.ownTurnUses <= 0 ||
    reference.ownTurnUses > 100 ||
    !Number.isFinite(reference.lifeReference) ||
    reference.lifeReference <= 0
  )
    throw Error("Invalid declared draw-choice reference budget");
  const scenarios = Array.from({ length: program.chosenCards + 1 }, (_, keptCards) => {
    const lifePerUse = keptCards * program.lifePerKeptCard;
    let life = reference.availableLife,
      weighted = 0,
      lifeFactors = 0,
      completedUses = 0;
    const uses = Array.from({ length: reference.ownTurnUses }, (_, index) => {
      const survives = life > lifePerUse;
      if (survives) {
        life -= lifePerUse;
        completedUses++;
      }
      const factor = survives
          ? Math.max(0, 1 - (reference.availableLife - life) / reference.lifeReference)
          : 0,
        net = survives ? keptCards : 0;
      weighted += net * factor;
      lifeFactors += factor;
      return {
        opportunity: index + 1,
        drawSelected: survives,
        lifePaid: survives ? lifePerUse : 0,
        remainingLife: life,
        handNet: net,
        lifeFactor: factor,
      };
    });
    return {
      keptCards,
      returnedCards: program.chosenCards - keptCards,
      lifePerUse,
      completedUses,
      uses,
      meanLifeFactor: lifeFactors / reference.ownTurnUses,
      meanWeightedHandNet: weighted / reference.ownTurnUses,
    };
  });
  const selected = [...scenarios].sort(
      (a, b) => b.meanWeightedHandNet - a.meanWeightedHandNet || a.lifePerUse - b.lifePerUse,
    )[0],
    body = {
      schemaVersion: "PerCardDrawChoiceReference@1" as const,
      visibility: "internal" as const,
      policyVersion: PER_CARD_DRAW_CHOICE_POLICY.version,
      programHash: program.programHash,
      reference,
      scenarios,
      selected,
      naturalDrawsBeforeEachTrigger: 1 as const,
      scope:
        "conditional-declared-branch-reference-not-event-frequency-or-player-choice-probability",
      selectionBenefitOwner: "returned-card-scenarios-only-no-free-filtering-on-paid-retention",
    };
  return { ...body, referenceHash: hash(body) };
}
