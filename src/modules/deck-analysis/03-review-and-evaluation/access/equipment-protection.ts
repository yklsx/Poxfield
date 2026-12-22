import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import {
  bindAccessSource,
  validatePhysicalAccessState,
  compileBoundComponentProgram,
} from "./access-window";
import { payWindowCosts } from "../kernel/plan-window-state";
import {
  resolveAndVerifyPinnedRules,
  type PinnedRulesReference,
  type CompactArtifactReader,
} from "@/modules/data-foundation/semantics/compact-rules-reference";
import { v16AbilitySchema } from "@/modules/data-foundation/semantics/rule-declarations-v16";
import { createBoundManaCompiler, type ManaWindowState } from "./mana-source-compiler";
import { compileBoundScheduledDrawProgram } from "./scheduled-draw-access";
import { compileBoundAttachmentDrawProgram } from "./attachment-draw-access";
import { compileBoundPermanentTutorProgramV2 } from "./access-window";
type Basic = Parameters<typeof bindAccessSource>[0];
type Ref = { oracleId: string; definitionId: string };
type Keyword = "haste" | "shroud" | "hexproof";
type Rules = {
  reference: PinnedRulesReference;
  reader: CompactArtifactReader;
  sourceRuntime?: "SourceEquipmentProtectionRuntime@1";
  companionSources?: Ref[];
};
export type EquipmentProtectionState = ManaWindowState & {
  protectionAttachments: Record<string, string>;
  protectionPreparationHistory?: string[];
};
export const BOUND_EQUIPMENT_PROTECTION_POLICY = Object.freeze({
  version: "BoundEquipmentProtectionPolicy@1",
  scope: "owned-ordinary-protection-equipment-resolved-actions-without-outside-intervention",
  timing: "own-main-empty-stack-actions-before-threat",
  payment: "deployment-and-transfer-from-shared-current-mana",
  coverage: "physical-target-legality-only-not-general-survival",
  rules: [
    "117.1a",
    "301.5",
    "301.5b",
    "301.5c",
    "301.5f",
    "701.3a",
    "702.6a",
    "702.11b",
    "702.18a",
    "704.5n",
  ],
});
export type BoundEquipmentProtectionProgram = {
  schemaVersion: "BoundEquipmentProtectionProgram@1";
  source: Ref & { faceIndex: number; profileHash: string };
  policyVersion: string;
  deploymentCost: string;
  equipCosts: string[];
  equipDefinitionId: string;
  keywords: Keyword[];
  sourceBindings: Array<{ definitionId: string; pointer: string; evidenceIds: string[] }>;
  sourceHash: string;
  rulesHash: string;
  programHash: string;
};
function need(value: unknown, reason: string): asserts value {
  if (!value) throw Error(reason);
}
function fixedCost(cost: string) {
  need(/^(?:\{(?:\d+|[WUBRGC])\})+$/.test(cost), "Equipment requires fixed printed cost");
  const pool = { generic: 0, W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 };
  for (const term of cost.matchAll(/\{(\d+|[WUBRGC])\}/g)) {
    const key = /^\d+$/.test(term[1]) ? "generic" : (term[1] as keyof typeof pool);
    pool[key] += key === "generic" ? Number(term[1]) : 1;
  }
  need(
    Object.values(pool).every((n) => Number.isSafeInteger(n) && n >= 0),
    "Invalid equipment payment",
  );
  return pool;
}
export function compileBoundEquipmentProtectionProgram(
  basic: Basic,
  ref: Ref,
  rules: Rules,
): BoundEquipmentProtectionProgram {
  const bound = bindAccessSource(basic, ref),
    { fact, card, source } = bound,
    face = source.face;
  need(
    fact.faces.length === 1 &&
      face.faceIndex === 0 &&
      fact.zone !== "command" &&
      face.cardTypes.length === 1 &&
      face.cardTypes[0] === "Artifact" &&
      face.subtypes.length === 1 &&
      face.subtypes[0] === "Equipment" &&
      face.supertypes.length === 0,
    "Equipment requires an ordinary artifact face",
  );
  need(
    card.profile.abilities.length === 2 &&
      !card.profile.unmodeledLines.length &&
      !("ruleProcedures" in card.profile && card.profile.ruleProcedures.length),
    "Equipment has additional unresolved obligations",
  );
  need(
    face.abilityLines.length === 2 &&
      face.abilityLines.map((l) => l.text).join("\n") === face.oracleText &&
      face.abilityLines.every(
        (l) => l.text === l.evidence.excerpt && l.evidence.sourceId === fact.oracleId,
      ),
    "Equipment printed line evidence mismatch",
  );
  const abilities = card.profile.abilities.map((a) => v16AbilitySchema.parse(a)),
    si = abilities.findIndex((a) => a.kind === "static"),
    ei = abilities.findIndex((a) => a.kind === "activated"),
    st = abilities[si],
    eq = abilities[ei];
  need(
    st?.kind === "static" &&
      eq?.kind === "activated" &&
      source.ability === card.profile.abilities[si],
    "Protection source must bind its static effect",
  );
  need(
    !st.conditions.length &&
      !eq.conditions.length &&
      eq.activationTiming === "sorcery" &&
      eq.limit.kind === "none-stated" &&
      eq.resolution === "stack",
    "Equipment requires ordinary sorcery equip",
  );
  for (const a of [st, eq])
    need(
      a.functionScope.kind === "zones" &&
        a.functionScope.zones.length === 1 &&
        a.functionScope.zones[0] === "battlefield",
      "Unsupported equipment function region",
    );
  const textOf = (a: typeof st | typeof eq) =>
    a.origin.lineIndexes
      .map((i) => {
        const l = face.abilityLines.find((l) => l.lineIndex === i);
        need(l, "Missing equipment printed line");
        return l.text;
      })
      .join("\n");
  const sm =
    /^Equipped creature has (haste|hexproof|shroud)(?: and (haste|hexproof|shroud))?\.?(?: \([^\n]*\))?$/.exec(
      textOf(st),
    );
  need(sm, "Unrecognized printed equipment static effect");
  const keywords = [...new Set(sm.slice(1).filter(Boolean) as Keyword[])].sort(),
    q = st.queries[0];
  need(
    keywords.some((k) => k === "shroud" || k === "hexproof") &&
      st.queries.length === 1 &&
      q?.kind === "objects" &&
      q.location.kind === "zone" &&
      q.location.zone === "battlefield" &&
      ["enchanted-object", "referenced-object"].includes(q.selection) &&
      /^equipped creature\.?$/i.test(q.qualifier ?? "") &&
      q.objects.anyOf.length === 1 &&
      q.objects.anyOf[0].allOf.every(
        (p) =>
          (p.kind === "card-type" && p.operator === "is" && p.value === "Creature") ||
          (p.kind === "source-relation" && ["enchanted-object", "linked-object"].includes(p.value)),
      ) &&
      q.objects.anyOf[0].allOf.some((p) => p.kind === "source-relation") &&
      st.instructions.length === keywords.length,
    "Equipment has an unbound beneficiary or keyword",
  );
  const declared = st.instructions
    .map((i) => {
      need(
        ["grant-keyword", "change-characteristics"].includes(i.operation) &&
          i.queryKeys.length === 1 &&
          i.queryKeys[0] === q.queryKey &&
          !i.quantityKeys.length &&
          i.duration === "while-source-battlefield",
        "Unsupported protection equipment instruction",
      );
      const k =
        "keyword" in i
          ? String(i.keyword)
          : /\bhas (haste|hexproof|shroud)\b/i.exec(i.statement)?.[1];
      need(k && keywords.includes(k as Keyword), "Equipment keyword differs from printed evidence");
      return k;
    })
    .sort();
  need(hash(declared) === hash(keywords), "Equipment has duplicate or missing static grants");
  const em =
    /^Equip ((?:\{(?:\d+|[WUBRGC])\})+)(?: \(((?:\{(?:\d+|[WUBRGC])\})+): Attach to target creature you control\. Equip only as a sorcery\.\))?$/.exec(
      textOf(eq),
    );
  need(em, "Unrecognized printed equip cost");
  if (em[2])
    need(hash(fixedCost(em[2])) === hash(fixedCost(em[1])), "Printed equip reminder cost mismatch");
  const printed = fixedCost(em[1]),
    activation = { generic: 0, W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 };
  for (const c of eq.costs) {
    need(c.kind === "mana", "Unsupported additional equip cost");
    activation.generic += c.generic;
    for (const color of ["W", "U", "B", "R", "G", "C"] as const) activation[color] += c.pips[color];
  }
  need(
    hash(printed) === hash(activation) &&
      eq.instructions.length === 1 &&
      eq.instructions[0].operation === "attach" &&
      eq.queries.length === 2,
    "Equip cost or operation differs from printed evidence",
  );
  const target = eq.queries.find((q) => q.kind === "objects" && q.selection === "target"),
    own = eq.queries.find((q) => q.kind === "objects" && q.selection === "source");
  need(
    target?.kind === "objects" &&
      target.perspective === "you" &&
      target.relation === "controlled-by" &&
      target.location.kind === "zone" &&
      target.location.zone === "battlefield" &&
      target.objects.anyOf.length === 1 &&
      target.objects.anyOf[0].allOf.length === 1 &&
      target.objects.anyOf[0].allOf[0].kind === "card-type" &&
      target.objects.anyOf[0].allOf[0].value === "Creature" &&
      target.objects.anyOf[0].allOf[0].operator === "is" &&
      own?.kind === "objects" &&
      eq.instructions[0].queryKeys.length === 2 &&
      eq.instructions[0].queryKeys.includes(target.queryKey) &&
      eq.instructions[0].queryKeys.includes(own.queryKey),
    "Equip target/source binding is incomplete",
  );
  fixedCost(face.manaCost!);
  const resolved = resolveAndVerifyPinnedRules(rules.reference, rules.reader);
  for (const r of BOUND_EQUIPMENT_PROTECTION_POLICY.rules)
    need(resolved.allowedRuleSet.has(r), "Equipment rule basis missing: " + r);
  const sourceBindings = abilities.map((_, i) => {
    const pointer = "/abilities/" + i,
      b = card.abilities.find((b) => b.pointer === pointer);
    need(b, "Missing equipment ability binding");
    return { definitionId: b.definitionId, pointer, evidenceIds: bound.bind(pointer).evidenceIds };
  });
  const body = {
    schemaVersion: "BoundEquipmentProtectionProgram@1" as const,
    source: { ...ref, faceIndex: face.faceIndex, profileHash: card.profileHash },
    policyVersion: BOUND_EQUIPMENT_PROTECTION_POLICY.version,
    deploymentCost: face.manaCost!,
    equipCosts: [em[1]],
    equipDefinitionId: sourceBindings[ei].definitionId,
    keywords,
    sourceBindings,
    sourceHash: hash({ face, profileHash: card.profileHash, semanticKey: card.semanticKey }),
    rulesHash: hash(resolved.reference),
  };
  return { ...body, programHash: hash(body) };
}
export function createBoundEquipmentProtectionExecutor(
  raw: Basic,
  refs: readonly Ref[],
  rules: Rules,
) {
  const basic = structuredClone(raw),
    programs = refs.map((r) => compileBoundEquipmentProtectionProgram(basic, r, rules)),
    byOracle = new Map(programs.map((p) => [p.source.oracleId, p]));
  need(byOracle.size === refs.length, "Duplicate equipment source");
  const mana = createBoundManaCompiler({
    ...rules,
    basic,
    sourcePolicy: "BoundManaSourcePolicy@3",
  });
  const companions = new Map<string, string>();
  for (const ref of rules.companionSources ?? []) {
    const candidates = [
        compileBoundScheduledDrawProgram(basic, ref),
        compileBoundAttachmentDrawProgram(basic, ref),
        compileBoundPermanentTutorProgramV2(basic, ref),
      ],
      p = candidates.find((c) => c.supported);
    need(p && p.supported, "Unresolved equipment companion lifecycle");
    companions.set(ref.oracleId, hash(p.program));
  }
  const bindingHash = hash({
    policy: BOUND_EQUIPMENT_PROTECTION_POLICY,
    programHashes: programs.map((p) => p.programHash).sort(),
    ...(rules.sourceRuntime
      ? { sourceRuntime: rules.sourceRuntime, companions: [...companions].sort() }
      : {}),
  });
  function validate(
    s: EquipmentProtectionState,
    resolvingStackPhysicalIds: readonly string[] = [],
  ) {
    validatePhysicalAccessState(basic, s, resolvingStackPhysicalIds);
    if ("physicalProtectionCounters" in s || "physicalProtectionHexproofUntilTurn" in s) {
      need(
        rules.sourceRuntime === "SourceEquipmentProtectionRuntime@1",
        "Physical response effects require explicit equipment runtime",
      );
      for (const field of [
        "physicalProtectionCounters",
        "physicalProtectionHexproofUntilTurn",
      ] as const)
        for (const [id, n] of Object.entries(
          (s as unknown as Record<string, Record<string, number>>)[field] ?? {},
        ))
          need(
            s.battlefield.includes(id) && Number.isSafeInteger(n) && n >= 0,
            "Invalid bound physical response effect",
          );
    }
    need(
      Number.isSafeInteger(s.turn) &&
        s.turn > 0 &&
        s.protectionAttachments &&
        typeof s.protectionAttachments === "object" &&
        !Array.isArray(s.protectionAttachments),
      "Invalid equipment lifecycle state",
    );
    need(
      s.battlefield.length === Object.keys(s.permanents).length &&
        s.battlefield.every((id) => {
          const p = s.permanents[id],
            c = s.cards.find((c) => c.physicalId === id);
          return (
            p &&
            c &&
            basic.cardFacts
              .find((f) => f.oracleId === c.oracleId)!
              .faces.some((f) => f.faceIndex === p.faceIndex) &&
            typeof p.tapped === "boolean" &&
            Number.isSafeInteger(p.enteredTurn) &&
            p.enteredTurn > 0 &&
            p.enteredTurn <= p.controllerSinceTurn &&
            p.controllerSinceTurn <= s.turn
          );
        }),
      "Invalid equipment permanent state",
    );
    need(
      ((!("tutorContinuousEffects" in s) && !("dynamicEntryReceipts" in s)) ||
        (rules.sourceRuntime === "SourceEquipmentProtectionRuntime@1" &&
          Array.isArray(
            (s as unknown as { tutorContinuousEffects: unknown[] }).tutorContinuousEffects,
          ) &&
          !(s as unknown as { tutorContinuousEffects: unknown[] }).tutorContinuousEffects.length &&
          !Object.keys(
            (s as unknown as { dynamicEntryReceipts: object }).dynamicEntryReceipts ?? {},
          ).length)) &&
        !("attachmentDrawReceipt" in s),
      "Equipment protection needs a declared extension for concurrent characteristic or death effects",
    );
    for (const [e, t] of Object.entries(s.protectionAttachments))
      need(
        typeof t === "string" &&
          e !== t &&
          s.cards.some((c) => c.physicalId === e && byOracle.has(c.oracleId)) &&
          s.cards.some((c) => c.physicalId === t),
        "Unbound physical equipment attachment",
      );
  }
  function fact(s: EquipmentProtectionState, id: string) {
    const c = s.cards.find((c) => c.physicalId === id);
    need(c, "Unknown equipment physical object");
    return basic.cardFacts.find((f) => f.oracleId === c.oracleId)!;
  }
  function program(s: EquipmentProtectionState, id: string) {
    const p = byOracle.get(fact(s, id).oracleId);
    need(p, "Unbound equipment physical source");
    return p;
  }
  function settleAttachments(
    initial: EquipmentProtectionState,
    resolvingStackPhysicalIds: readonly string[] = [],
  ) {
    validate(initial, resolvingStackPhysicalIds);
    for (const id of initial.battlefield) {
      const f = fact(initial, id),
        face = f.faces.find((f) => f.faceIndex === initial.permanents[id].faceIndex)!,
        card = basic.intrinsicCapabilities.cards.find((c) => c.oracleId === f.oracleId)!;
      need(!card.profile.unmodeledLines.length, "Unresolved battlefield source lines");
      if (byOracle.has(f.oracleId)) {
        need(
          initial.permanents[id].faceIndex === program(initial, id).source.faceIndex,
          "Unbound battlefield equipment face",
        );
        continue;
      }
      if (companions.has(f.oracleId)) continue;
      if (face.cardTypes.includes("Creature")) targetKeywords(initial, id);
      else
        need(
          mana.compile({ oracleId: f.oracleId, faceIndex: face.faceIndex }).supported,
          "Unresolved battlefield continuous or other effect",
        );
    }
    const s = structuredClone(initial);
    for (const [e, t] of Object.entries(s.protectionAttachments))
      if (
        !s.battlefield.includes(e) ||
        !s.battlefield.includes(t) ||
        !fact(s, t).faces[s.permanents[t].faceIndex].cardTypes.includes("Creature")
      )
        delete s.protectionAttachments[e];
    return s;
  }
  function targetKeywords(s: EquipmentProtectionState, id: string): Keyword[] {
    const f = fact(s, id),
      card = basic.intrinsicCapabilities.cards.find((c) => c.oracleId === f.oracleId)!;
    need(
      f.faces.length === 1 &&
        s.permanents[id]?.faceIndex === 0 &&
        /^\d+$/.test(f.faces[0].toughness ?? "") &&
        Number(f.faces[0].toughness) > 0,
      "Equipment target requires ordinary creature characteristics",
    );
    need(
      !card.profile.unmodeledLines.length &&
        !("ruleProcedures" in card.profile && card.profile.ruleProcedures.length),
      "Equipment target has unmodeled obligations",
    );
    const result: Keyword[] = [],
      until = (s as unknown as { physicalProtectionHexproofUntilTurn?: Record<string, number> })
        .physicalProtectionHexproofUntilTurn?.[id];
    if (rules.sourceRuntime && until !== undefined && until >= s.turn) result.push("hexproof");
    const component = compileBoundComponentProgram(basic, { oracleId: f.oracleId, faceIndex: 0 });
    if (component.supported) {
      if (component.program.haste) result.push("haste");
      for (const [e, t] of Object.entries(s.protectionAttachments))
        if (t === id) result.push(...program(s, e).keywords);
      return [...new Set(result)].sort();
    }
    for (const b of card.abilities)
      bindAccessSource(basic, { oracleId: f.oracleId, definitionId: b.definitionId });
    for (const a of card.profile.abilities.map((a) => v16AbilitySchema.parse(a))) {
      if (a.kind === "static")
        for (const i of a.instructions) {
          need(
            !a.conditions.length &&
              a.queries.length === 0 &&
              i.operation === "keyword" &&
              "keyword" in i &&
              ["flying", "haste", "shroud", "hexproof"].includes(String(i.keyword)),
            "Equipment target has an unresolved continuous effect",
          );
          if (["haste", "shroud", "hexproof"].includes(String(i.keyword)))
            result.push(i.keyword as Keyword);
        }
      else
        need(
          a.kind === "activated" &&
            !a.conditions.length &&
            a.instructions.length === 1 &&
            a.instructions[0].operation === "add-mana",
          "Equipment target has unresolved entry, death or other effects",
        );
    }
    for (const [e, t] of Object.entries(s.protectionAttachments))
      if (t === id) result.push(...program(s, e).keywords);
    return [...new Set(result)].sort();
  }
  function receipt(
    initial: EquipmentProtectionState,
    state: EquipmentProtectionState,
    action: unknown,
  ) {
    const body = {
      schemaVersion: "BoundEquipmentProtectionReceipt@1" as const,
      bindingHash,
      inputHash: hash(initial),
      stateHash: hash(state),
      action,
    };
    return { state, equipmentProtectionReceipt: { ...body, receiptHash: hash(body) } };
  }
  const fees = (s: EquipmentProtectionState, costs: string[]) =>
    payWindowCosts(
      {
        hand: {},
        battlefield: {},
        graveyard: {},
        command: {},
        tapped: {},
        mana: s.mana,
        life: s.life,
      },
      costs,
    );
  function deploy(initial: EquipmentProtectionState, ref: { physicalId: string }) {
    const s = settleAttachments(initial),
      p = program(s, ref.physicalId);
    if (s.phase !== "main" || !s.hand.includes(ref.physicalId)) return { transitions: [] };
    return {
      transitions: fees(s, [p.deploymentCost]).map((fee) => {
        const next = structuredClone(s);
        next.mana = fee.mana;
        next.life = fee.life;
        next.hand = next.hand.filter((id) => id !== ref.physicalId);
        next.battlefield.push(ref.physicalId);
        next.permanents[ref.physicalId] = {
          faceIndex: p.source.faceIndex,
          enteredTurn: s.turn,
          controllerSinceTurn: s.turn,
          tapped: false,
        };
        return receipt(initial, next, { kind: "deploy", ...ref });
      }),
    };
  }
  function equip(
    initial: EquipmentProtectionState,
    ref: { physicalId: string; targetPhysicalId: string },
  ) {
    const s = settleAttachments(initial),
      p = program(s, ref.physicalId);
    if (
      s.phase !== "main" ||
      !s.battlefield.includes(ref.physicalId) ||
      s.permanents[ref.physicalId].faceIndex !== p.source.faceIndex ||
      !s.battlefield.includes(ref.targetPhysicalId) ||
      ref.physicalId === ref.targetPhysicalId ||
      !fact(s, ref.targetPhysicalId).faces[
        s.permanents[ref.targetPhysicalId].faceIndex
      ].cardTypes.includes("Creature")
    )
      return { transitions: [] };
    if (targetKeywords(s, ref.targetPhysicalId).includes("shroud")) return { transitions: [] };
    return {
      transitions: fees(s, p.equipCosts).map((fee) => {
        const next = structuredClone(s);
        next.mana = fee.mana;
        next.life = fee.life;
        next.protectionAttachments[ref.physicalId] = ref.targetPhysicalId;
        return receipt(initial, next, { kind: "equip", ...ref });
      }),
    };
  }
  function inspectProtection(
    initial: EquipmentProtectionState,
    threat: {
      targetPhysicalId: string;
      threatIsTargeted: boolean;
      threatController: "you" | "opponent";
    },
  ) {
    const s = settleAttachments(initial);
    need(
      typeof threat.threatIsTargeted === "boolean" &&
        ["you", "opponent"].includes(threat.threatController),
      "Invalid equipment threat",
    );
    const present = s.battlefield.includes(threat.targetPhysicalId),
      keywords = present ? targetKeywords(s, threat.targetPhysicalId) : [],
      sourcePhysicalIds = Object.entries(s.protectionAttachments)
        .filter(([, t]) => t === threat.targetPhysicalId)
        .map(([e]) => e)
        .sort(),
      protectedTarget =
        present &&
        threat.threatIsTargeted &&
        (keywords.includes("shroud") ||
          (threat.threatController === "opponent" && keywords.includes("hexproof"))),
      body = {
        schemaVersion: "BoundEquipmentProtectionReceipt@1" as const,
        bindingHash,
        inputHash: hash(initial),
        threat,
        protected: protectedTarget,
        sourcePhysicalIds,
        keywords,
      };
    return { ...body, receiptHash: hash(body) };
  }
  function checkStartupProtection(
    initial: EquipmentProtectionState,
    request: {
      slots: Array<{
        zone: "hand" | "battlefield" | "graveyard" | "exile" | "command";
        physicalIds: string[];
      }>;
      manaCosts: string[];
      threat: Parameters<typeof inspectProtection>[1];
    },
  ) {
    const s = settleAttachments(initial);
    need(
      Array.isArray(request.slots) &&
        request.slots.length > 0 &&
        request.slots.every(
          (slot) =>
            ["hand", "battlefield", "graveyard", "exile", "command"].includes(slot.zone) &&
            Array.isArray(slot.physicalIds) &&
            slot.physicalIds.length > 0 &&
            new Set(slot.physicalIds).size === slot.physicalIds.length &&
            slot.physicalIds.every((id) => s.cards.some((c) => c.physicalId === id)),
        ),
      "Unbound equipment startup slots",
    );
    need(
      request.slots.some(
        (slot) =>
          slot.zone === "battlefield" && slot.physicalIds.includes(request.threat.targetPhysicalId),
      ),
      "Equipment protection target is not a required battlefield component slot",
    );
    need(Array.isArray(request.manaCosts), "Missing equipment startup costs");
    request.manaCosts.forEach(fixedCost);
    const assigned = new Map<string, number>();
    function augment(index: number, seen: Set<string>): boolean {
      for (const id of s[request.slots[index].zone]) {
        if (!request.slots[index].physicalIds.includes(id) || seen.has(id)) continue;
        seen.add(id);
        const prior = assigned.get(id);
        if (prior === undefined || augment(prior, seen)) {
          assigned.set(id, index);
          return true;
        }
      }
      return false;
    }
    const protection = inspectProtection(s, request.threat),
      matched = request.slots.every((_, i) => augment(i, new Set())),
      transitions =
        matched && protection.protected
          ? fees(s, request.manaCosts).map((fee) =>
              receipt(
                initial,
                { ...structuredClone(s), mana: fee.mana, life: fee.life },
                {
                  kind: "startup-under-established-protection",
                  request,
                  protectionReceiptHash: protection.receiptHash,
                },
              ),
            )
          : [];
    const body = {
      schemaVersion: "BoundEquipmentProtectionReceipt@1" as const,
      bindingHash,
      inputHash: hash({ initial, request }),
      status: transitions.length ? ("ready" as const) : ("not-ready" as const),
      protectionReceiptHash: protection.receiptHash,
      transitionHashes: transitions.map((r) => r.equipmentProtectionReceipt.receiptHash),
    };
    return { ...body, transitions, receiptHash: hash(body) };
  }
  return {
    bindingHash,
    programs: structuredClone(programs),
    deploy,
    equip,
    inspectProtection,
    settleAttachments,
    checkStartupProtection,
    keywordsFor(
      initial: EquipmentProtectionState,
      id: string,
      resolvingStackPhysicalIds: readonly string[] = [],
    ) {
      const s = settleAttachments(initial, resolvingStackPhysicalIds);
      return s.battlefield.includes(id) ? targetKeywords(s, id) : [];
    },
  };
}
