import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { bindAccessSource, validatePhysicalAccessState } from "./access-window";
import { payWindowCosts, validateWindowCostExpressions } from "../kernel/plan-window-state";
import type { ManaWindowState } from "./mana-source-compiler";
import { v16AbilitySchema } from "@/modules/data-foundation/semantics/rule-declarations-v16";
type Basic = Parameters<typeof bindAccessSource>[0];
type Ref = { oracleId: string; definitionId: string };
type Use = { physicalId: string; definitionId: string };
export const BOUND_ATTACHMENT_DRAW_POLICY = Object.freeze({
  version: "BoundAttachmentDrawPolicy@1",
  scope: "printed-equipment-and-ordinary-owned-mana-creature-zero-toughness-death",
  activation: "own-main-no-outside-actions",
  payment: "deployment-then-equip-shared-physical-pool",
  death: "attach-then-state-based-action-then-linked-last-known-trigger",
  otherEffects: "no-external-characteristic-modifiers-replacements-or-other-death-triggers",
  rules: [
    "301.5",
    "301.5c",
    "301.5d",
    "301.5f",
    "603.6c",
    "603.10a",
    "700.4",
    "702.6a",
    "704.3",
    "704.5f",
    "704.5n",
    "121.2",
    "704.5b",
  ],
});
export type BoundAttachmentDrawProgram = {
  schemaVersion: "BoundAttachmentDrawProgram@1";
  policyVersion: typeof BOUND_ATTACHMENT_DRAW_POLICY.version;
  source: Ref & { faceIndex: number; profileHash: string };
  sourceHash: string;
  programHash: string;
  creature: false;
  haste: false;
  printedManaCost: string;
  equipManaCost: string[];
  equipDefinitionId: string;
  powerDelta: number;
  toughnessDelta: number;
  drawCount: number;
  sourceBindings: Array<{ definitionId: string; pointer: string; evidenceIds: string[] }>;
  rules: readonly string[];
};
type Receipt = {
  schemaVersion: "BoundAttachmentDrawReceipt@1";
  physicalId: string;
  definitionId: string;
  programHash: string;
  targetPhysicalId: string;
  drawResolved: boolean;
  failedDraw: boolean;
  receiptHash: string;
};
export type AttachmentDrawState = ManaWindowState & { attachmentDrawReceipt?: Receipt };
class Unsupported extends Error {}
function need(c: unknown, m: string): asserts c {
  if (!c) throw new Unsupported(m);
}
const words: Record<string, number> = {
    a: 1,
    an: 1,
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
  },
  count = (s: string) => (/^\d+$/.test(s) ? Number(s) : words[s.toLowerCase()]);
export function compileBoundAttachmentDrawProgram(
  basic: Basic,
  ref: Ref,
): { supported: true; program: BoundAttachmentDrawProgram } | { supported: false; reason: string } {
  const bound = bindAccessSource(basic, ref),
    { card, fact, source } = bound,
    face = source.face;
  try {
    need(
      fact.zone !== "command" &&
        fact.faces.length === 1 &&
        face.faceIndex === 0 &&
        face.cardTypes.length === 1 &&
        face.cardTypes[0] === "Artifact" &&
        face.subtypes.length === 1 &&
        face.subtypes[0] === "Equipment" &&
        face.supertypes.length === 0,
      "Attachment draw requires ordinary nonlegendary equipment",
    );
    need(
      face.manaCost &&
        validateWindowCostExpressions([face.manaCost]).supported &&
        !/[XP]/.test(face.manaCost),
      "Attachment source requires fixed printed deployment cost",
    );
    need(
      card.profile.abilities.length === 3 &&
        card.profile.unmodeledLines.length === 0 &&
        (!("ruleProcedures" in card.profile) || !card.profile.ruleProcedures.length),
      "Attachment source has additional rule procedures or effects",
    );
    const parsed = card.profile.abilities.map((a) => v16AbilitySchema.safeParse(a));
    need(
      parsed.every((a) => a.success),
      "Attachment abilities require complete declarations",
    );
    const abilities = parsed.map((a) => {
        if (!a.success) throw Error("Invalid attachment declaration");
        return a.data;
      }),
      st = abilities.find((a) => a.kind === "static"),
      tr = abilities.find((a) => a.kind === "triggered"),
      eq = abilities.find((a) => a.kind === "activated");
    need(
      st &&
        tr &&
        tr.kind === "triggered" &&
        eq &&
        eq.kind === "activated" &&
        source.ability === card.profile.abilities[abilities.indexOf(tr)],
      "Attachment source does not bind its death trigger",
    );
    need(
      face.abilityLines.map((l) => l.text).join("\n") === face.oracleText,
      "Printed attachment face differs from bound lines",
    );
    const textOf = (a: (typeof abilities)[number]) =>
      a.origin.lineIndexes
        .map((i) => {
          const l = face.abilityLines.find((l) => l.lineIndex === i);
          need(
            l && l.evidence.sourceId === fact.oracleId && l.evidence.excerpt === l.text,
            "Detached attachment evidence",
          );
          return l.text;
        })
        .join("\n");
    const sm = /^Equipped creature gets ([+-]\d+)\/([+-]\d+)\.$/.exec(textOf(st)),
      tm = /^Whenever equipped creature dies, draw (\w+|\d+) cards?\.$/i.exec(textOf(tr)),
      em = /^Equip ((?:\{\d+\}|\{[WUBRGC]\})+)(?: \([^\n]+\))?$/.exec(textOf(eq));
    need(sm && tm && em, "Attachment source includes unsupported or conditional clauses");
    const ownScope = (a: (typeof abilities)[number]) =>
      a.functionScope.kind === "zones" &&
      a.functionScope.zones.length === 1 &&
      a.functionScope.zones[0] === "battlefield" &&
      a.conditions.length === 0;
    need(abilities.every(ownScope), "Attachment source needs extra scope or conditions");
    const linked = (
      a: (typeof abilities)[number],
      keys: string[],
      zone: string,
      selection: string,
    ) => {
      const qs = a.queries.filter((q) => keys.includes(q.queryKey));
      return (
        qs.length === 1 &&
        qs[0].kind === "objects" &&
        qs[0].location.kind === "zone" &&
        qs[0].location.zone === zone &&
        qs[0].selection === selection &&
        qs[0].objects.anyOf.length === 1 &&
        qs[0].objects.anyOf[0].allOf.length === 2 &&
        qs[0].objects.anyOf[0].allOf.some(
          (p) => p.kind === "card-type" && p.operator === "is" && p.value === "Creature",
        ) &&
        qs[0].objects.anyOf[0].allOf.some(
          (p) => p.kind === "source-relation" && p.value === "linked-object",
        )
      );
    };
    need(
      st.instructions.length === 1 &&
        st.instructions[0].operation === "modify-power-toughness" &&
        linked(st, st.instructions[0].queryKeys, "battlefield", "referenced-object"),
      "Attachment stat modifier is not bound to the equipped creature",
    );
    const values = st.quantities.filter((q) =>
      st.instructions[0].quantityKeys.includes(q.quantityKey),
    );
    need(
      values.length === 2 &&
        values.every((q) => q.kind === "constant") &&
        values[0].kind === "constant" &&
        values[1].kind === "constant" &&
        values[0].value === Number(sm[1]) &&
        values[1].value === Number(sm[2]) &&
        values[1].value < 0,
      "Attachment printed and declared stat changes disagree",
    );
    need(
      tr.limit.kind === "none-stated" &&
        tr.events.length === 1 &&
        tr.events[0].kind === "zone-change" &&
        linked(tr, tr.events[0].queryKeys, "graveyard", "event-object") &&
        tr.instructions.length === 1 &&
        tr.instructions[0].operation === "draw",
      "Attachment death and draw chain is not complete",
    );
    const dq = tr.queries.filter((q) => tr.instructions[0].queryKeys.includes(q.queryKey)),
      dv = tr.quantities.filter((q) => tr.instructions[0].quantityKeys.includes(q.quantityKey)),
      drawCount = count(tm[1]);
    need(
      dq.length === 1 &&
        dq[0].kind === "players" &&
        dq[0].players === "you" &&
        dv.length === 1 &&
        dv[0].kind === "constant" &&
        dv[0].value === drawCount &&
        Number.isSafeInteger(drawCount) &&
        drawCount > 0,
      "Attachment draw beneficiary or amount disagrees with printing",
    );
    need(
      eq.activationTiming === "sorcery" &&
        eq.resolution === "stack" &&
        eq.limit.kind === "none-stated" &&
        eq.instructions.length === 1 &&
        eq.instructions[0].operation === "attach" &&
        eq.costs.length === 1 &&
        eq.costs[0].kind === "mana",
      "Equip timing, limits or extra payment needs state",
    );
    const fee = eq.costs[0],
      equipManaCost = [
        ...(fee.generic ? ["{" + fee.generic + "}"] : []),
        ...Object.entries(fee.pips).flatMap(([color, n]) =>
          Array.from({ length: n }, () => "{" + color + "}"),
        ),
      ];
    if (!equipManaCost.length) equipManaCost.push("{0}");
    need(equipManaCost.join("") === em[1], "Equip payment differs from its printed clause");
    const eqs = eq.queries.filter((q) => eq.instructions[0].queryKeys.includes(q.queryKey));
    need(
      eqs.length === 2 &&
        eqs.some((q) => q.kind === "objects" && q.selection === "source") &&
        eqs.some(
          (q) =>
            q.kind === "objects" &&
            q.selection === "target" &&
            q.perspective === "you" &&
            q.relation === "controlled-by" &&
            q.location.kind === "zone" &&
            q.location.zone === "battlefield" &&
            q.objects.anyOf.length === 1 &&
            q.objects.anyOf[0].allOf.length === 1 &&
            q.objects.anyOf[0].allOf[0].kind === "card-type" &&
            q.objects.anyOf[0].allOf[0].operator === "is" &&
            q.objects.anyOf[0].allOf[0].value === "Creature",
        ),
      "Equip must target an ordinary creature you control",
    );
    const sourceBindings = abilities.map((a, i) => {
        const pointer = "/abilities/" + i,
          b = card.abilities.find((b) => b.pointer === pointer);
        need(b, "Missing attachment ability identity");
        const proof = bound.bind(pointer);
        return { definitionId: b.definitionId, pointer, evidenceIds: proof.evidenceIds };
      }),
      body: Omit<BoundAttachmentDrawProgram, "programHash"> = {
        schemaVersion: "BoundAttachmentDrawProgram@1",
        policyVersion: BOUND_ATTACHMENT_DRAW_POLICY.version,
        source: { ...ref, faceIndex: face.faceIndex, profileHash: card.profileHash },
        sourceHash: hash({
          fact,
          profileHash: card.profileHash,
          semanticKey: card.semanticKey,
          policy: BOUND_ATTACHMENT_DRAW_POLICY,
        }),
        creature: false,
        haste: false,
        printedManaCost: face.manaCost,
        equipManaCost,
        equipDefinitionId: sourceBindings[abilities.indexOf(eq)].definitionId,
        powerDelta: Number(sm[1]),
        toughnessDelta: Number(sm[2]),
        drawCount,
        sourceBindings,
        rules: BOUND_ATTACHMENT_DRAW_POLICY.rules,
      };
    return { supported: true, program: { ...body, programHash: hash(body) } };
  } catch (e) {
    if (e instanceof Unsupported) return { supported: false, reason: e.message };
    throw e;
  }
}
export function createBoundAttachmentDrawExecutor(raw: Basic, refs: readonly Ref[]) {
  const basic = structuredClone(raw),
    programs = new Map<string, BoundAttachmentDrawProgram>();
  for (const ref of refs) {
    const c = compileBoundAttachmentDrawProgram(basic, ref);
    if (!c.supported) throw Error(c.reason);
    const key = JSON.stringify([ref.oracleId, ref.definitionId]);
    if (programs.has(key)) throw Error("Duplicate attachment source");
    programs.set(key, c.program);
  }
  function physical(s: AttachmentDrawState) {
    validatePhysicalAccessState(basic, s);
    if (
      !Number.isSafeInteger(s.turn) ||
      s.turn < 1 ||
      s.battlefield.length !== Object.keys(s.permanents).length ||
      s.battlefield.some((id) => !s.permanents[id])
    )
      throw Error("Invalid attachment permanent lifecycle");
  }
  function program(s: AttachmentDrawState, r: Use) {
    const card = s.cards.find((c) => c.physicalId === r.physicalId),
      p = card && programs.get(JSON.stringify([card.oracleId, r.definitionId]));
    if (!p) throw Error("Unknown physical attachment source");
    return p;
  }
  function targetReason(
    state: AttachmentDrawState,
    id: string,
    program: BoundAttachmentDrawProgram,
  ) {
    if (!state.battlefield.includes(id)) return "no-battlefield-target";
    const entry = state.permanents[id],
      card = state.cards.find((c) => c.physicalId === id)!,
      fact = basic.cardFacts.find((f) => f.oracleId === card.oracleId)!,
      profile = basic.intrinsicCapabilities.cards.find((c) => c.oracleId === card.oracleId)!;
    if (
      fact.zone === "command" ||
      fact.faces.length !== 1 ||
      entry.faceIndex !== 0 ||
      !fact.faces[0].cardTypes.includes("Creature") ||
      !/^\d+$/.test(fact.faces[0].toughness ?? "")
    )
      return "unsupported-target-characteristics";
    if (Number(fact.faces[0].toughness) + program.toughnessDelta > 0)
      return "target-survives-attachment";
    if (!profile.abilities.length) return "unsupported-target-binding";
    bindAccessSource(basic, {
      oracleId: card.oracleId,
      definitionId: profile.abilities[0].definitionId,
    });
    const parsed = profile.profile.abilities.map((a) => v16AbilitySchema.safeParse(a));
    if (
      profile.profile.unmodeledLines.length ||
      ("ruleProcedures" in profile.profile && profile.profile.ruleProcedures.length) ||
      parsed.some((a) => !a.success)
    )
      return "unsupported-target-rule-procedure";
    const abilities = parsed.map((a) => {
      if (!a.success) throw Error("Invalid fuel declaration");
      return a.data;
    });
    if (
      !abilities.some(
        (a) => a.kind === "activated" && a.instructions.some((i) => i.operation === "add-mana"),
      ) ||
      abilities.some((a) =>
        a.kind === "static"
          ? a.instructions.some(
              (i) =>
                i.operation !== "keyword" ||
                !("keyword" in i) ||
                !["flying", "haste"].includes(String(i.keyword)),
            )
          : a.kind !== "activated" ||
            a.conditions.length > 0 ||
            a.instructions.length !== 1 ||
            a.instructions[0].operation !== "add-mana",
      )
    )
      return "unsupported-target-entry-death-or-continuous-effects";
    const effects = (state as unknown as { tutorContinuousEffects?: unknown[] })
      .tutorContinuousEffects;
    if (effects?.length)
      throw Error("Attachment target has unmodeled dynamic characteristic effects");
    return null;
  }
  function deploy(initial: AttachmentDrawState, ref: Use) {
    physical(initial);
    const p = program(initial, ref);
    if (initial.attachmentDrawReceipt)
      throw Error("Cannot deploy during attachment trigger resolution");
    if (initial.phase !== "main" || !initial.hand.includes(ref.physicalId))
      return { transitions: [] as Array<{ state: AttachmentDrawState }> };
    return {
      transitions: payWindowCosts(
        {
          hand: {},
          battlefield: {},
          graveyard: {},
          command: {},
          tapped: {},
          mana: initial.mana,
          life: initial.life,
        },
        [p.printedManaCost],
      ).map((fee) => {
        const state = structuredClone(initial);
        state.mana = fee.mana;
        state.life = fee.life;
        state.hand = state.hand.filter((id) => id !== ref.physicalId);
        state.battlefield.push(ref.physicalId);
        state.permanents[ref.physicalId] = {
          faceIndex: 0,
          enteredTurn: state.turn,
          controllerSinceTurn: state.turn,
          tapped: false,
        };
        physical(state);
        return { state };
      }),
    };
  }
  function prepareDeathDraw(initial: AttachmentDrawState, ref: Use & { targetPhysicalId: string }) {
    physical(initial);
    const p = program(initial, ref);
    if (initial.attachmentDrawReceipt) throw Error("Attachment trigger already pending");
    const reason = targetReason(initial, ref.targetPhysicalId, p);
    if (reason?.startsWith("unsupported-")) throw Error("Unsupported attachment target: " + reason);
    if (initial.phase !== "main" || !initial.battlefield.includes(ref.physicalId) || reason)
      return { transitions: [] as Array<{ state: AttachmentDrawState }> };
    return {
      transitions: payWindowCosts(
        {
          hand: {},
          battlefield: {},
          graveyard: {},
          command: {},
          tapped: {},
          mana: initial.mana,
          life: initial.life,
        },
        p.equipManaCost,
      ).map((fee) => {
        const state = structuredClone(initial);
        state.mana = fee.mana;
        state.life = fee.life;
        state.battlefield = state.battlefield.filter((id) => id !== ref.targetPhysicalId);
        delete state.permanents[ref.targetPhysicalId];
        state.graveyard.push(ref.targetPhysicalId);
        const body: Omit<Receipt, "receiptHash"> = {
          schemaVersion: "BoundAttachmentDrawReceipt@1",
          physicalId: ref.physicalId,
          definitionId: ref.definitionId,
          programHash: p.programHash,
          targetPhysicalId: ref.targetPhysicalId,
          drawResolved: false,
          failedDraw: false,
        };
        state.attachmentDrawReceipt = { ...body, receiptHash: hash(body) };
        physical(state);
        return { state };
      }),
    };
  }
  function pending(s: AttachmentDrawState, r: Use) {
    physical(s);
    const p = program(s, r),
      t = s.attachmentDrawReceipt;
    if (
      !t ||
      t.physicalId !== r.physicalId ||
      t.definitionId !== r.definitionId ||
      t.programHash !== p.programHash ||
      !s.graveyard.includes(t.targetPhysicalId)
    )
      throw Error("No bound attachment death trigger");
    const { receiptHash, ...body } = t;
    if (hash(body) !== receiptHash) throw Error("Detached attachment receipt");
    return { p, t };
  }
  function resolveKnownDraw(
    initial: AttachmentDrawState,
    ref: Use,
    choice: { knownTopCount: number },
  ) {
    const { p, t } = pending(initial, ref);
    if (t.drawResolved) throw Error("Attachment draw already resolved");
    const top = choice.knownTopCount,
      count = Math.min(initial.library.length, p.drawCount);
    if (
      !Number.isSafeInteger(top) ||
      top < count ||
      top > initial.library.length ||
      initial.library.slice(0, top).some((id) => !initial.knownPhysicalIds.includes(id))
    )
      throw Error("Missing actual attachment draw observations");
    const state = structuredClone(initial),
      drawn = state.library.splice(0, count);
    state.hand.push(...drawn);
    const { receiptHash: _old, ...body } = t,
      next = { ...body, drawResolved: true, failedDraw: count < p.drawCount };
    state.attachmentDrawReceipt = { ...next, receiptHash: hash(next) };
    return { state, knownTopCount: top - count, drawn };
  }
  function finishUse(initial: AttachmentDrawState, ref: Use) {
    const { t } = pending(initial, ref);
    if (!t.drawResolved) throw Error("Attachment draw is not complete");
    const state = structuredClone(initial);
    delete state.attachmentDrawReceipt;
    physical(state);
    return { state, lostAfterResolution: t.failedDraw };
  }
  return {
    programs: [...programs.values()].map((p) => structuredClone(p)),
    targetReason,
    deploy,
    prepareDeathDraw,
    resolveKnownDraw,
    finishUse,
  };
}
