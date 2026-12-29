/**
 * Single-pass native `ForgeCardIR@1` signal index for S-21 deterministic synergy detection.
 */
import type { z } from "zod";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import type { CardFactProfile } from "@/lib/workflow/contracts";
import type {
  ForgeCardIR,
  ForgeLoweredAbility,
  ForgeLoweredOperation,
  ForgeSelectorAst,
  ForgeTokenSpec,
} from "@/modules/data-foundation/forge-compiler/contracts";
import { forgeSelectorTargetsLandsOnly } from "@/modules/data-foundation/forge-compiler/forge-selector-evaluator";
import type { RoleAwareBasicHandoff as BasicAnalysisHandoffV7 } from "../../../01-basic-analysis/basic-v2";
import type {
  AddRelationParams,
  IndexedAbility,
  endpointSchema,
} from "./mechanism-contracts";

export function flattenOps(ops: readonly ForgeLoweredOperation[]): ForgeLoweredOperation[] {
  const out: ForgeLoweredOperation[] = [];
  for (const op of ops) {
    out.push(op);
    if (op.subOps && op.subOps.length > 0) {
      out.push(...flattenOps(op.subOps));
    }
  }
  return out;
}

export function isSelfOnlySelector(sel: ForgeSelectorAst | undefined): boolean {
  if (!sel || sel.anyOf.length === 0) return false;
  return sel.anyOf.every((b) =>
    b.allOf.some((p) => p.kind === "source-relation" && p.value === "source"),
  );
}

export function isOpponentOnlySelector(sel: ForgeSelectorAst | undefined): boolean {
  if (!sel || sel.anyOf.length === 0) return false;
  return sel.anyOf.every((b) => b.perspective === "opponent");
}

export function isPermanentFact(fact: CardFactProfile): boolean {
  const types = fact.faces[0]?.cardTypes ?? [];
  return ["Artifact", "Battle", "Creature", "Enchantment", "Land", "Planeswalker"].some((t) =>
    types.includes(t),
  );
}

export function isFrontLand(fact: CardFactProfile): boolean {
  return fact.faces[0]?.cardTypes.includes("Land") ?? false;
}

export function isOneShotForgeAbility(ab: ForgeLoweredAbility, fact: CardFactProfile): boolean {
  if (ab.kind === "spell" || ab.kind === "saga-chapter") return true;
  if (ab.kind === "activated") {
    return Boolean(
      ab.costs?.sacrificesSelf || ab.costs?.items.some((c) => c.kind === "exile" && c.isSelf),
    );
  }
  if (ab.kind === "triggered" && ab.trigger) {
    if (
      (ab.trigger.canonicalEvent === "etb" || ab.trigger.canonicalEvent === "dies") &&
      isSelfOnlySelector(ab.trigger.validCard)
    ) {
      return true;
    }
  }
  return !isPermanentFact(fact);
}

export type ForgeAbilityRecord = {
  fact: CardFactProfile;
  ir: ForgeCardIR;
  ab: ForgeLoweredAbility;
  ops: ForgeLoweredOperation[];
  abIdx: number;
  definitionId: string;
  pointer: string;
  isOneShot: boolean;
};

export type TokenProducerRec = {
  rec: ForgeAbilityRecord;
  opIdx: number;
  op: ForgeLoweredOperation;
  specs: ForgeTokenSpec[];
  producesMana: boolean;
};

export type SacOutletRec = {
  rec: ForgeAbilityRecord;
  costIdx: number;
  selector: ForgeSelectorAst;
  isFreeRepeatable: boolean;
};

export type CounterProducerRec = {
  rec: ForgeAbilityRecord;
  opIdx: number;
  op: ForgeLoweredOperation;
  counterType: string | null;
  isWildcard: boolean;
};

export type CounterPayoffRec = {
  rec: ForgeAbilityRecord;
  suffix: string;
  statement: string;
  counterType: string | null;
  isWildcard: boolean;
  isRepeatableCost: boolean;
};

export type GyConsumerRec = {
  rec: ForgeAbilityRecord;
  suffix: string;
  statement: string;
  kind: "recursion" | "gy-exile-cost" | "gy-cast-permission";
  exileCostCount?: number | "X";
};

export type GySupplierRec = {
  rec: ForgeAbilityRecord;
  suffix: string;
  statement: string;
  kind: "mill" | "surveil" | "discard" | "entomb" | "sacrifice";
};

export type ForgeSignalIndex = {
  effectiveFacts: CardFactProfile[];
  factById: Map<string, CardFactProfile>;
  permanentCards: CardFactProfile[];
  spellCards: CardFactProfile[];
  creatureCards: CardFactProfile[];
  planeswalkerCards: CardFactProfile[];
  sagaCards: CardFactProfile[];
  tappedLands: CardFactProfile[];
  records: ForgeAbilityRecord[];
  oneShotDefIds: Set<string>;
  oncePerTurnDefIds: Set<string>;
  synthEntries: IndexedAbility[];
  tokenProducers: TokenProducerRec[];
  sacOutlets: SacOutletRec[];
  etbTriggers: Array<{
    rec: ForgeAbilityRecord;
    selector: ForgeSelectorAst | undefined;
    isSelfOnly: boolean;
    statement: string;
  }>;
  selfEtbPermanents: ForgeAbilityRecord[];
  castTriggers: Array<{
    rec: ForgeAbilityRecord;
    selector: ForgeSelectorAst | undefined;
    originZone: "exile" | "graveyard" | "library" | "nonhand" | null;
    statement: string;
  }>;
  ltbTriggers: Array<{
    rec: ForgeAbilityRecord;
    selector: ForgeSelectorAst | undefined;
    isSelfOnly: boolean;
    statement: string;
  }>;
  selfBounceEngines: Array<{
    rec: ForgeAbilityRecord;
    suffix: string;
    selector: ForgeSelectorAst | undefined;
    statement: string;
    kind: "self-bounce" | "return-cost";
  }>;
  exileCastEnablers: Array<{ rec: ForgeAbilityRecord; suffix: string; statement: string }>;
  gyCastEnablers: Array<{ rec: ForgeAbilityRecord; suffix: string; statement: string }>;
  diesTriggers: Array<{
    rec: ForgeAbilityRecord;
    selector: ForgeSelectorAst | undefined;
    isSelfOnly: boolean;
    statement: string;
  }>;
  selfDiesPermanents: ForgeAbilityRecord[];
  attackTriggers: Array<{ rec: ForgeAbilityRecord; statement: string }>;
  repeatableDamageSources: Array<{ rec: ForgeAbilityRecord; opIdx: number; statement: string }>;
  damageMultipliers: Array<{ rec: ForgeAbilityRecord; opIdx: number; statement: string }>;
  manaMultipliers: Array<{
    rec: ForgeAbilityRecord;
    suffix: string;
    selector: ForgeSelectorAst | undefined;
    statement: string;
  }>;
  counterProducers: CounterProducerRec[];
  counterPayoffs: CounterPayoffRec[];
  counterRemovers: Array<{
    rec: ForgeAbilityRecord;
    opIdx: number;
    counterType: string | null;
    statement: string;
  }>;
  gyConsumers: GyConsumerRec[];
  gySuppliers: GySupplierRec[];
  blinkEngines: Array<{ rec: ForgeAbilityRecord; opIdx: number; op: ForgeLoweredOperation }>;
  copyPermanentOps: Array<{ rec: ForgeAbilityRecord; opIdx: number; op: ForgeLoweredOperation }>;
  copySpellOps: Array<{ rec: ForgeAbilityRecord; opIdx: number; op: ForgeLoweredOperation }>;
  doublers: Array<{ rec: ForgeAbilityRecord; opIdx: number; op: ForgeLoweredOperation }>;
  untappers: Array<{ rec: ForgeAbilityRecord; opIdx: number; op: ForgeLoweredOperation }>;
  tapManaProducers: Array<{ rec: ForgeAbilityRecord; opIdx: number; op: ForgeLoweredOperation }>;
  landRampSuppliers: Array<{ rec: ForgeAbilityRecord; opIdx: number; op: ForgeLoweredOperation }>;
  landfallTriggers: Array<{ rec: ForgeAbilityRecord; statement: string }>;
  drawOps: Array<{ rec: ForgeAbilityRecord; opIdx: number; op: ForgeLoweredOperation }>;
  drawReplacements: Array<{ rec: ForgeAbilityRecord; opIdx: number; op: ForgeLoweredOperation }>;
  drawTriggers: Array<{ rec: ForgeAbilityRecord; statement: string }>;
  lifeGainers: Array<{ rec: ForgeAbilityRecord; opIdx: number; op: ForgeLoweredOperation }>;
  lifeLossSources: Array<{ rec: ForgeAbilityRecord; suffix: string; statement: string }>;
  lifeGainedTriggers: Array<{ rec: ForgeAbilityRecord; statement: string }>;
  lifeLostTriggers: Array<{ rec: ForgeAbilityRecord; statement: string }>;
  discardEnablers: Array<{
    rec: ForgeAbilityRecord;
    suffix: string;
    statement: string;
    kind: "discard" | "loot" | "cost" | "cycling";
  }>;
  discardTriggers: Array<{
    rec: ForgeAbilityRecord;
    selector: ForgeSelectorAst | undefined;
    statement: string;
  }>;
  cyclingCards: CardFactProfile[];
  cycledTriggers: Array<{ rec: ForgeAbilityRecord; statement: string }>;
  countPayoffs: Array<{
    rec: ForgeAbilityRecord;
    opIdx: number;
    selector: ForgeSelectorAst;
    statement: string;
  }>;
  costReducers: Array<{
    rec: ForgeAbilityRecord;
    opIdx: number;
    selector: ForgeSelectorAst;
    statement: string;
  }>;
  entryUntappers: Array<{
    rec: ForgeAbilityRecord;
    selectorKind: "land" | "gate";
    statement: string;
  }>;
  // Stage 4c: Specific persistent static lords (subtype / token / keyword / ChosenType gated)
  staticLords: Array<{
    rec: ForgeAbilityRecord;
    opIdx: number;
    selector: ForgeSelectorAst;
    statement: string;
    isConditional: boolean;
  }>;
  /** Lowercased dominant creature subtypes for evaluating `ChosenType` ("Choose a creature type") payoffs. */
  dominantCreatureSubtypes: Set<string>;
  // Stage 3: Topdeck / Flash / Scry / Surveil / Opponent-Action indexes
  scryProducers: Array<{ rec: ForgeAbilityRecord; opIdx: number; op: ForgeLoweredOperation }>;
  surveilProducers: Array<{ rec: ForgeAbilityRecord; opIdx: number; op: ForgeLoweredOperation }>;
  topdeckManipulators: Array<{
    rec: ForgeAbilityRecord;
    opIdx: number;
    statement: string;
    kind: "scry" | "surveil" | "dig-top" | "hand-to-top" | "topdeck-tutor";
  }>;
  topdeckCastPermissions: Array<{ rec: ForgeAbilityRecord; opIdx: number; statement: string }>;
  miracleCards: CardFactProfile[];
  topdeckCmcPayoffs: Array<{ rec: ForgeAbilityRecord; opIdx: number; statement: string }>;
  scryTriggers: Array<{ rec: ForgeAbilityRecord; statement: string }>;
  surveilTriggers: Array<{ rec: ForgeAbilityRecord; statement: string }>;
  flashGranters: Array<{ rec: ForgeAbilityRecord; opIdx: number; statement: string }>;
  flashPayoffs: Array<{ rec: ForgeAbilityRecord; opIdx: number; statement: string }>;
  oppDrawEnablers: Array<{ rec: ForgeAbilityRecord; opIdx: number; statement: string }>;
  oppSearchEnablers: Array<{ rec: ForgeAbilityRecord; opIdx: number; statement: string }>;
  oppDiscardEnablers: Array<{ rec: ForgeAbilityRecord; opIdx: number; statement: string }>;
  oppDrawPayoffs: Array<{ rec: ForgeAbilityRecord; suffix: string; statement: string }>;
  oppSearchPayoffs: Array<{ rec: ForgeAbilityRecord; suffix: string; statement: string }>;
  oppDiscardPayoffs: Array<{ rec: ForgeAbilityRecord; suffix: string; statement: string }>;
};

export type ForgeMatcherContext = {
  basic: BasicAnalysisHandoffV7;
  forgeCardsByOracle: ReadonlyMap<string, ForgeCardIR>;
  index: ForgeSignalIndex;
  addRelation: (params: AddRelationParams) => void;
  cardEnd: (fact: CardFactProfile) => z.infer<typeof endpointSchema>;
  abEnd: (rec: ForgeAbilityRecord, suffix: string) => z.infer<typeof endpointSchema>;
};

export function buildForgeSignalIndex(
  basic: BasicAnalysisHandoffV7,
  forgeCardsByOracle: ReadonlyMap<string, ForgeCardIR>,
): ForgeSignalIndex {
  // Merge intrinsic CDA subtypes (e.g., Planar Nexus) onto front face
  const effectiveFacts = basic.cardFacts.map((fact) => {
    const intrinsicRow = basic.staticCharacteristics.intrinsic.cards.find(
      (r) => r.oracleId === fact.oracleId && r.zone === fact.zone,
    );
    if (!intrinsicRow) return fact;
    return {
      ...fact,
      faces: fact.faces.map((face) =>
        face.faceIndex === 0 ? { ...face, subtypes: [...intrinsicRow.subtypes] } : face,
      ),
    };
  });

  const factById = new Map(effectiveFacts.map((f) => [f.oracleId, f]));
  const capCardByOracle = new Map(basic.intrinsicCapabilities.cards.map((c) => [c.oracleId, c]));
  const permanentCards = effectiveFacts.filter(isPermanentFact);
  const spellCards = effectiveFacts.filter((f) => !isFrontLand(f));
  const creatureCards = effectiveFacts.filter((f) => f.faces[0]?.cardTypes.includes("Creature"));
  const planeswalkerCards = effectiveFacts.filter((f) =>
    f.faces[0]?.cardTypes.includes("Planeswalker"),
  );
  // Infer dominant creature subtypes for `ChosenType` ("Choose a creature type") tribal payoffs
  const subtypeCounts = new Map<string, number>();
  const commanderCreatureSubtypes = new Set<string>();
  const NON_TRIBAL_SUBTYPES = new Set([
    "plains", "island", "swamp", "mountain", "forest", "gate", "desert", "lair", "locus",
    "equipment", "vehicle", "treasure", "food", "clue", "blood", "powerstone", "map", "junk",
    "aura", "saga", "shrine", "curse", "class", "case", "room", "role", "background", "arcane",
    "lesson", "trap", "adventure", "attraction", "contraption", "fortification",
  ]);
  for (const fact of effectiveFacts) {
    const front = fact.faces[0];
    if (!front) continue;
    const isCreatureOrKindred =
      front.cardTypes.includes("Creature") ||
      front.cardTypes.includes("Kindred") ||
      front.cardTypes.includes("Tribal");
    if (!isCreatureOrKindred) continue;
    for (const sub of front.subtypes) {
      const low = sub.toLowerCase();
      if (NON_TRIBAL_SUBTYPES.has(low)) continue;
      subtypeCounts.set(low, (subtypeCounts.get(low) ?? 0) + fact.quantity);
      if (fact.zone === "command") commanderCreatureSubtypes.add(low);
    }
  }
  const dominantCreatureSubtypes = new Set<string>();
  for (const [sub, count] of subtypeCounts) {
    if (count >= 8 || (commanderCreatureSubtypes.has(sub) && count >= 5)) {
      dominantCreatureSubtypes.add(sub);
    }
  }
  const sagaCards = effectiveFacts.filter(
    (f) =>
      f.faces[0]?.subtypes.includes("Saga") ||
      (forgeCardsByOracle.get(f.oracleId)?.faces.some((fc) =>
        fc.abilities.some((a) => a.kind === "saga-chapter"),
      ) ?? false),
  );

  const records: ForgeAbilityRecord[] = [];
  const oneShotDefIds = new Set<string>();
  const oncePerTurnDefIds = new Set<string>();
  const synthEntries: IndexedAbility[] = [];

  const tokenProducers: TokenProducerRec[] = [];
  const sacOutlets: SacOutletRec[] = [];
  const etbTriggers: ForgeSignalIndex["etbTriggers"] = [];
  const selfEtbPermanents: ForgeAbilityRecord[] = [];
  const castTriggers: ForgeSignalIndex["castTriggers"] = [];
  const ltbTriggers: ForgeSignalIndex["ltbTriggers"] = [];
  const selfBounceEngines: ForgeSignalIndex["selfBounceEngines"] = [];
  const exileCastEnablers: ForgeSignalIndex["exileCastEnablers"] = [];
  const gyCastEnablers: ForgeSignalIndex["gyCastEnablers"] = [];
  const diesTriggers: ForgeSignalIndex["diesTriggers"] = [];
  const selfDiesPermanents: ForgeAbilityRecord[] = [];
  const attackTriggers: ForgeSignalIndex["attackTriggers"] = [];
  const repeatableDamageSources: ForgeSignalIndex["repeatableDamageSources"] = [];
  const damageMultipliers: ForgeSignalIndex["damageMultipliers"] = [];
  const manaMultipliers: ForgeSignalIndex["manaMultipliers"] = [];
  const counterProducers: CounterProducerRec[] = [];
  const counterPayoffs: CounterPayoffRec[] = [];
  const counterRemovers: ForgeSignalIndex["counterRemovers"] = [];
  const gyConsumers: GyConsumerRec[] = [];
  const gySuppliers: GySupplierRec[] = [];
  const blinkEngines: ForgeSignalIndex["blinkEngines"] = [];
  const copyPermanentOps: ForgeSignalIndex["copyPermanentOps"] = [];
  const copySpellOps: ForgeSignalIndex["copySpellOps"] = [];
  const doublers: ForgeSignalIndex["doublers"] = [];
  const untappers: ForgeSignalIndex["untappers"] = [];
  const tapManaProducers: ForgeSignalIndex["tapManaProducers"] = [];
  const landRampSuppliers: ForgeSignalIndex["landRampSuppliers"] = [];
  const landfallTriggers: ForgeSignalIndex["landfallTriggers"] = [];
  const drawOps: ForgeSignalIndex["drawOps"] = [];
  const drawReplacements: ForgeSignalIndex["drawReplacements"] = [];
  const drawTriggers: ForgeSignalIndex["drawTriggers"] = [];
  const lifeGainers: ForgeSignalIndex["lifeGainers"] = [];
  const lifeLossSources: ForgeSignalIndex["lifeLossSources"] = [];
  const lifeGainedTriggers: ForgeSignalIndex["lifeGainedTriggers"] = [];
  const lifeLostTriggers: ForgeSignalIndex["lifeLostTriggers"] = [];
  const discardEnablers: ForgeSignalIndex["discardEnablers"] = [];
  const discardTriggers: ForgeSignalIndex["discardTriggers"] = [];
  const cyclingCards: CardFactProfile[] = [];
  const cycledTriggers: ForgeSignalIndex["cycledTriggers"] = [];
  const countPayoffs: ForgeSignalIndex["countPayoffs"] = [];
  const costReducers: ForgeSignalIndex["costReducers"] = [];
  const entryUntappers: ForgeSignalIndex["entryUntappers"] = [];
  const staticLords: ForgeSignalIndex["staticLords"] = [];
  const tappedLands: CardFactProfile[] = [];
  const scryProducers: ForgeSignalIndex["scryProducers"] = [];
  const surveilProducers: ForgeSignalIndex["surveilProducers"] = [];
  const topdeckManipulators: ForgeSignalIndex["topdeckManipulators"] = [];
  const topdeckCastPermissions: ForgeSignalIndex["topdeckCastPermissions"] = [];
  const miracleCards: CardFactProfile[] = [];
  const topdeckCmcPayoffs: ForgeSignalIndex["topdeckCmcPayoffs"] = [];
  const scryTriggers: ForgeSignalIndex["scryTriggers"] = [];
  const surveilTriggers: ForgeSignalIndex["surveilTriggers"] = [];
  const flashGranters: ForgeSignalIndex["flashGranters"] = [];
  const flashPayoffs: ForgeSignalIndex["flashPayoffs"] = [];
  const oppDrawEnablers: ForgeSignalIndex["oppDrawEnablers"] = [];
  const oppSearchEnablers: ForgeSignalIndex["oppSearchEnablers"] = [];
  const oppDiscardEnablers: ForgeSignalIndex["oppDiscardEnablers"] = [];
  const oppDrawPayoffs: ForgeSignalIndex["oppDrawPayoffs"] = [];
  const oppSearchPayoffs: ForgeSignalIndex["oppSearchPayoffs"] = [];
  const oppDiscardPayoffs: ForgeSignalIndex["oppDiscardPayoffs"] = [];

  for (const fact of effectiveFacts) {
    const ir = forgeCardsByOracle.get(fact.oracleId);
    const capCard = capCardByOracle.get(fact.oracleId);
    if (!ir) continue;

    if (isFrontLand(fact) && ir.summary.entersTapped) {
      tappedLands.push(fact);
    }
    if (
      fact.keywords.some((k) => k.toLowerCase() === "miracle") ||
      ir.faces.some((f) => f.abilities.some((a) => a.forgeHead === "K:Miracle"))
    ) {
      miracleCards.push(fact);
    }
    if (
      fact.keywords.some((k) => /cycling/i.test(k)) ||
      ir.faces.some((f) =>
        f.abilities.some(
          (a) => a.forgeHead.startsWith("K:Cycling") || a.forgeHead.startsWith("K:TypeCycling"),
        ),
      )
    ) {
      cyclingCards.push(fact);
    }

    let abIdx = 0;
    for (const face of ir.faces) {
      for (const ab of face.abilities) {
        const currentIdx = abIdx++;
        const capDef = capCard?.abilities[currentIdx] ?? capCard?.abilities[0];
        const definitionId =
          capDef?.definitionId ??
          `forge:${hash({ oracleId: fact.oracleId, abilityId: ab.abilityId, irHash: ir.irHash })}`;
        const pointer = capDef?.pointer ?? `/abilities/${currentIdx}`;
        const ops = flattenOps(ab.operations);
        const isOneShot = isOneShotForgeAbility(ab, fact);
        if (isOneShot) oneShotDefIds.add(definitionId);
        if (ab.oncePerTurn) oncePerTurnDefIds.add(definitionId);

        const rec: ForgeAbilityRecord = {
          fact,
          ir,
          ab,
          ops,
          abIdx: currentIdx,
          definitionId,
          pointer,
          isOneShot,
        };
        records.push(rec);

        // Minimal IndexedAbility stub for chain/anchor synthesizer compatibility
        synthEntries.push({
          fact,
          definitionId,
          pointer,
          ability: {
            kind: ab.kind === "saga-chapter" ? "triggered" : ab.kind,
            origin: { faceIndex: face.faceIndex, lineIndexes: [0] },
            conditions: [],
            queries: [],
            instructions: [],
          },
        });

        // --- Index Costs: sacrifice outlets & counter-removal outlets (e.g. Tayam RemoveAnyCounter!) ---
        if (ab.costs) {
          ab.costs.items.forEach((cost, costIdx) => {
            if (cost.kind === "sacrifice" && !cost.isSelf) {
              const isFreeRepeatable =
                ab.kind === "activated" && !ab.costs!.tapsSelf && ab.costs!.totalManaValue === 0;
              sacOutlets.push({
                rec,
                costIdx,
                selector: cost.selector,
                isFreeRepeatable,
              });
              gySuppliers.push({
                rec,
                suffix: `costs/${costIdx}`,
                statement: `Sacrifice outlet (${cost.selectorRaw})`,
                kind: "sacrifice",
              });
            } else if (cost.kind === "remove-counters") {
              const rawCt = cost.counterType.toUpperCase();
              const isWild = rawCt === "ANY" || rawCt === "ALL";
              counterPayoffs.push({
                rec,
                suffix: `costs/${costIdx}`,
                statement: ab.description ?? `Remove ${cost.count} ${cost.counterType} counter(s)`,
                counterType: isWild ? null : rawCt,
                isWildcard: isWild,
                isRepeatableCost: ab.kind === "activated",
              });
            } else if (cost.kind === "discard" && !cost.isSelf) {
              gySuppliers.push({
                rec,
                suffix: `costs/${costIdx}`,
                statement: `Discard cost (${cost.selectorRaw})`,
                kind: "discard",
              });
              discardEnablers.push({
                rec,
                suffix: `costs/${costIdx}`,
                statement: ab.description ?? `Discard cost (${cost.selectorRaw})`,
                kind: "cost",
              });
            } else if (cost.kind === "pay-life") {
              // Stage 4b denoise rule: exclude 1-2 life painlands / one-shot small life payments!
              const smallLife = typeof cost.amount === "number" && cost.amount <= 2;
              const isPainOrFetchLand = isFrontLand(fact) && smallLife;
              if (!isPainOrFetchLand && !(isOneShot && smallLife)) {
                lifeLossSources.push({
                  rec,
                  suffix: `costs/${costIdx}`,
                  statement: ab.description ?? `Pay ${cost.amount} life`,
                });
              }
            } else if (cost.kind === "exile" && cost.fromZone === "graveyard" && !cost.isSelf) {
              gyConsumers.push({
                rec,
                suffix: `costs/${costIdx}`,
                statement: ab.description ?? `Exile from graveyard cost (${cost.selectorRaw})`,
                kind: "gy-exile-cost",
                exileCostCount: cost.count,
              });
            } else if (cost.kind === "return-to-hand" && !cost.isSelf) {
              selfBounceEngines.push({
                rec,
                suffix: `costs/${costIdx}`,
                selector: undefined,
                statement: ab.description ?? `Return to hand cost (${cost.selectorRaw})`,
                kind: "return-cost",
              });
            }
          });
        }

        // --- Index Triggers (`T:`) ---
        if (ab.kind === "triggered" && ab.trigger) {
          const trig = ab.trigger;
          const validCard = trig.validCard;
          if (!isOpponentOnlySelector(validCard)) {
            if (trig.canonicalEvent === "etb") {
              const selfOnly = isSelfOnlySelector(validCard);
              if (selfOnly && isPermanentFact(fact)) {
                selfEtbPermanents.push(rec);
              } else if (!selfOnly) {
                etbTriggers.push({
                  rec,
                  selector: validCard,
                  isSelfOnly: false,
                  statement: trig.statement,
                });
                if (validCard && forgeSelectorTargetsLandsOnly(validCard)) {
                  landfallTriggers.push({ rec, statement: trig.statement });
                }
              }
            } else if (trig.canonicalEvent === "spell-cast") {
              const isCastLock = ops.some((o) => o.op === "interaction-counterspell");
              if (!isCastLock && !isSelfOnlySelector(validCard)) {
                const origRaw = (trig.originZone ?? "").toLowerCase();
                const stmtLower = trig.statement.toLowerCase();
                let castOrigin: "exile" | "graveyard" | "library" | "nonhand" | null = null;
                if (origRaw === "exile" || /\bcast\b[^.,\n]*\bfrom exile\b/.test(stmtLower)) {
                  castOrigin = "exile";
                } else if (
                  origRaw === "graveyard" ||
                  /\bcast\b[^.,\n]*\bfrom (?:your |a )?graveyard\b/.test(stmtLower)
                ) {
                  castOrigin = "graveyard";
                } else if (
                  origRaw === "library" ||
                  /\bcast\b[^.,\n]*\bfrom (?:the top of )?your library\b/.test(stmtLower)
                ) {
                  castOrigin = "library";
                } else if (
                  /\bfrom anywhere other than your hand\b/.test(stmtLower) ||
                  /\bother than your hand\b/.test(stmtLower)
                ) {
                  castOrigin = "nonhand";
                }
                castTriggers.push({
                  rec,
                  selector: validCard,
                  originZone: castOrigin,
                  statement: trig.statement,
                });
              }
            } else if (trig.canonicalEvent === "ltb") {
              const selfOnly = isSelfOnlySelector(validCard);
              if (isPermanentFact(fact)) {
                ltbTriggers.push({
                  rec,
                  selector: validCard,
                  isSelfOnly: selfOnly,
                  statement: trig.statement,
                });
              }
            } else if (trig.canonicalEvent === "dies" || trig.canonicalEvent === "sacrificed") {
              const selfOnly = isSelfOnlySelector(validCard);
              if (selfOnly && isPermanentFact(fact)) {
                selfDiesPermanents.push(rec);
              } else if (!selfOnly) {
                diesTriggers.push({
                  rec,
                  selector: validCard,
                  isSelfOnly: false,
                  statement: trig.statement,
                });
              }
            } else if (trig.canonicalEvent === "attacks") {
              attackTriggers.push({ rec, statement: trig.statement });
            } else if (
              trig.canonicalEvent === "tap-for-mana" &&
              ops.some((o) => o.op === "add-mana")
            ) {
              manaMultipliers.push({
                rec,
                suffix: "events/0",
                selector: validCard,
                statement: trig.statement,
              });
            } else if (trig.canonicalEvent === "counter-added") {
              const stmt = trig.statement.toLowerCase();
              let trigCounterType: string | null = null;
              if (/\+1\/\+1/.test(stmt)) trigCounterType = "P1P1";
              else if (/-1\/-1/.test(stmt)) trigCounterType = "M1M1";
              else if (/\benergy\b/.test(stmt)) trigCounterType = "ENERGY";
              else if (/\boil\b/.test(stmt)) trigCounterType = "OIL";
              else if (/\bcharge\b/.test(stmt)) trigCounterType = "CHARGE";
              else if (/\btime\b/.test(stmt)) trigCounterType = "TIME";
              else if (/\bshield\b/.test(stmt)) trigCounterType = "SHIELD";
              else if (/\blore\b/.test(stmt)) trigCounterType = "LORE";
              else if (/\bpoison\b/.test(stmt)) trigCounterType = "POISON";
              else if (/\bloyalty\b/.test(stmt)) trigCounterType = "LOYALTY";
              counterPayoffs.push({
                rec,
                suffix: "events/0",
                statement: trig.statement,
                counterType: trigCounterType,
                isWildcard: trigCounterType === null,
                isRepeatableCost: false,
              });
            } else if (trig.canonicalEvent === "drawn") {
              drawTriggers.push({ rec, statement: trig.statement });
            } else if (trig.canonicalEvent === "life-gained") {
              lifeGainedTriggers.push({ rec, statement: trig.statement });
            } else if (trig.canonicalEvent === "life-lost") {
              const condClause = trig.statement.split(",")[0] ?? trig.statement;
              const isOppLifeLoss = /\b(?:an|each)\s+opponent\b/i.test(condClause);
              if (!isOppLifeLoss) {
                lifeLostTriggers.push({ rec, statement: trig.statement });
              }
            } else if (trig.mode === "Cycled") {
              // Exclude self-only "When you cycle CARDNAME" triggers (e.g. Slice and Dice, Nimble Obstructionist, Decree of Justice)!
              const isSelfCycle =
                isSelfOnlySelector(validCard) ||
                /^when\s+you\s+cycle\s+(?:this\b|~)/i.test(trig.statement) ||
                (trig.statement.toLowerCase().startsWith("when you cycle ") &&
                  !trig.statement.toLowerCase().includes("a card") &&
                  !trig.statement.toLowerCase().includes("another"));
              if (!isSelfCycle) {
                cycledTriggers.push({ rec, statement: trig.statement });
              }
            } else if (trig.canonicalEvent === "discarded") {
              const condClause = trig.statement.split(",")[0] ?? trig.statement;
              const isOppDisc =
                isOpponentOnlySelector(validCard) ||
                /\b(?:an|each)\s+opponent\b/i.test(condClause);
              const isSelfDisc = isSelfOnlySelector(validCard);
              if (!isOppDisc && !isSelfDisc) {
                if (/\bcycle\b/i.test(condClause)) {
                  cycledTriggers.push({ rec, statement: trig.statement });
                } else {
                  discardTriggers.push({ rec, selector: validCard, statement: trig.statement });
                }
              }
            } else if (trig.mode === "Scry") {
              scryTriggers.push({ rec, statement: trig.statement });
            } else if (trig.mode === "Surveil") {
              surveilTriggers.push({ rec, statement: trig.statement });
            }
          }
          // Opponent-action triggers (Stage 3): check selector perspective OR trigger-condition clause (before first comma), never the effect clause!
          const trigConditionClause = trig.statement.split(",")[0] ?? trig.statement;
          const isYouOnlySelector =
            Boolean(validCard && validCard.anyOf.length > 0) &&
            validCard!.anyOf.every((b) => b.perspective === "you");
          const isOppTrigger =
            isOpponentOnlySelector(validCard) ||
            (!isYouOnlySelector &&
              /\b(?:an|each|that)\s+opponent\b/i.test(trigConditionClause));
          if (isOppTrigger) {
            if (trig.canonicalEvent === "drawn") {
              oppDrawPayoffs.push({ rec, suffix: "events/0", statement: trig.statement });
            } else if (trig.mode === "SearchedLibrary") {
              oppSearchPayoffs.push({ rec, suffix: "events/0", statement: trig.statement });
            } else if (trig.canonicalEvent === "discarded") {
              oppDiscardPayoffs.push({ rec, suffix: "events/0", statement: trig.statement });
            }
          }
        }

        // --- Index `K:ETBReplacement:Other:AddExtraCounter` (e.g. Tayam!) as BOTH ETB trigger & counter producer ---
        if (
          ab.kind === "replacement" &&
          ab.forgeHead.startsWith("K:ETBReplacement:") &&
          ops.some((o) => o.op === "put-counter")
        ) {
          const pcOp = ops.find((o) => o.op === "put-counter")!;
          if (pcOp.selector && !isSelfOnlySelector(pcOp.selector)) {
            etbTriggers.push({
              rec,
              selector: pcOp.selector,
              isSelfOnly: false,
              statement: ab.description ?? pcOp.statement,
            });
          }
        }

        // --- Entry untappers ---
        if (
          (ab.kind === "static" || ab.kind === "replacement") &&
          ab.description &&
          /\b(?:lands?|gates?)\s+you\s+control\s+enter(?:s)?\s+(?:the\s+battlefield\s+)?untapped\b/i.test(
            ab.description,
          )
        ) {
          entryUntappers.push({
            rec,
            selectorKind: /\bgates?\b/i.test(ab.description) ? "gate" : "land",
            statement: ab.description,
          });
        }

        // --- Index Operations ---
        ops.forEach((op, opIdx) => {
          // 1. Scaling Count$Valid payoffs (works on Mana, Pump/Continuous PT, Draw, Token, GainLife, etc.!)
          const countExpr = op.manaProduction?.amount ?? op.amount;
          if (countExpr?.kind === "valid-count" && !isOpponentOnlySelector(countExpr.selector)) {
            countPayoffs.push({
              rec,
              opIdx,
              selector: countExpr.selector,
              statement: op.statement || ab.description || `Scales with ${countExpr.selectorRaw}`,
            });
          } else if (countExpr?.kind === "counter-count") {
            const rawCt = countExpr.counterType.toUpperCase();
            counterPayoffs.push({
              rec,
              suffix: `instructions/${opIdx}`,
              statement: op.statement || `Scales with ${countExpr.counterType} counters`,
              counterType: rawCt === "ALL" || rawCt === "ANY" ? null : rawCt,
              isWildcard: rawCt === "ALL" || rawCt === "ANY",
              isRepeatableCost: false,
            });
          }

          // 2. Tokens (with exact ForgeTokenSpec!)
          if (
            op.op === "create-token" &&
            op.affectedPlayer !== "opponent" &&
            op.affectedPlayer !== "targeted-controller"
          ) {
            const specs: ForgeTokenSpec[] =
              op.tokenSpecs && op.tokenSpecs.length > 0
                ? op.tokenSpecs
                : [
                    {
                      scriptId: "generic_creature",
                      name: "Token",
                      colors: [],
                      types: ["Creature"],
                      supertypes: [],
                      cardTypes: ["Creature"],
                      subtypes: [],
                      power: "1",
                      toughness: "1",
                      hasDynamicPt: false,
                      keywords: [],
                      producesMana: false,
                      producedManaColors: [],
                      oracle: null,
                    },
                  ];
            tokenProducers.push({
              rec,
              opIdx,
              op,
              specs,
              producesMana: specs.some((s) => s.producesMana),
            });
          }

          // 3. Counters / Proliferate / Remove-Counter (Stage 4e: all typed counters allowed; strict type-matching enforced in matcher)
          if (op.op === "put-counter" || op.op === "proliferate") {
            const cType = op.op === "proliferate" ? null : (op.counterType?.toUpperCase() ?? null);
            counterProducers.push({
              rec,
              opIdx,
              op,
              counterType: cType,
              isWildcard: op.op === "proliferate",
            });
          }
          if (
            op.op === "remove-counter" &&
            !isSelfOnlySelector(op.selector) &&
            op.affectedPlayer !== "opponent"
          ) {
            const rawCt = op.counterType?.toUpperCase() ?? null;
            const cType = rawCt === "ALL" || rawCt === "ANY" ? null : rawCt;
            counterRemovers.push({
              rec,
              opIdx,
              counterType: cType,
              statement: ab.description ?? op.statement,
            });
          }

          // 4. Recursion / Graveyard supply (Stage 4a: surveil, gy-exile-cost, gy-cast-permission)
          if (
            op.op === "recursion-reanimate" &&
            op.affectedPlayer !== "opponent" &&
            op.affectedPlayer !== "targeted-controller"
          ) {
            gyConsumers.push({
              rec,
              suffix: `instructions/${opIdx}`,
              statement: op.statement,
              kind: "recursion",
            });
          }
          if (op.op === "mill" && op.affectedPlayer !== "opponent") {
            gySuppliers.push({
              rec,
              suffix: `instructions/${opIdx}`,
              statement: op.statement,
              kind: "mill",
            });
          }
          if (op.op === "surveil" && op.affectedPlayer !== "opponent") {
            gySuppliers.push({
              rec,
              suffix: `instructions/${opIdx}`,
              statement: op.statement,
              kind: "surveil",
            });
          }
          if (op.op === "discard" && op.affectedPlayer === "you") {
            gySuppliers.push({
              rec,
              suffix: `instructions/${opIdx}`,
              statement: op.statement,
              kind: "discard",
            });
            discardEnablers.push({
              rec,
              suffix: `instructions/${opIdx}`,
              statement: ab.description ?? op.statement,
              kind: "discard",
            });
          }
          if (
            op.op === "discard" &&
            op.affectedPlayer === "each-player"
          ) {
            discardEnablers.push({
              rec,
              suffix: `instructions/${opIdx}`,
              statement: ab.description ?? op.statement,
              kind: "discard",
            });
          }
          if (
            op.op === "loot-connive" &&
            op.affectedPlayer !== "opponent" &&
            op.affectedPlayer !== "targeted-controller"
          ) {
            discardEnablers.push({
              rec,
              suffix: `instructions/${opIdx}`,
              statement: ab.description ?? op.statement,
              kind: "loot",
            });
          }
          if (
            op.op === "tutor-search" &&
            op.destinationZone === "graveyard" &&
            op.affectedPlayer !== "opponent" &&
            op.affectedPlayer !== "targeted-controller"
          ) {
            gySuppliers.push({
              rec,
              suffix: `instructions/${opIdx}`,
              statement: op.statement,
              kind: "entomb",
            });
          }
          if (
            op.op === "cast-or-play-permission" &&
            (op.originZone === "graveyard" ||
              /\b(?:play|cast)\b[^.\n]*\bfrom your graveyard\b/i.test(
                `${op.statement} ${ab.description ?? ""}`,
              ))
          ) {
            gyConsumers.push({
              rec,
              suffix: `instructions/${opIdx}`,
              statement: ab.description ?? op.statement,
              kind: "gy-cast-permission",
            });
            gyCastEnablers.push({
              rec,
              suffix: `instructions/${opIdx}`,
              statement: ab.description ?? op.statement,
            });
          }
          if (
            op.op === "impulse-draw" ||
            (op.op === "cast-or-play-permission" &&
              (op.originZone === "exile" ||
                /\bfrom exile\b/i.test(`${op.statement} ${ab.description ?? ""}`)))
          ) {
            if (op.affectedPlayer !== "opponent" && op.affectedPlayer !== "targeted-controller") {
              exileCastEnablers.push({
                rec,
                suffix: `instructions/${opIdx}`,
                statement: ab.description ?? op.statement,
              });
            }
          }
          if (
            op.op === "self-bounce-engine" &&
            op.affectedPlayer !== "opponent" &&
            op.affectedPlayer !== "targeted-controller" &&
            !isSelfOnlySelector(op.selector)
          ) {
            selfBounceEngines.push({
              rec,
              suffix: `instructions/${opIdx}`,
              selector: op.selector,
              statement: ab.description ?? op.statement,
              kind: "self-bounce",
            });
          }

          // 5. Blink, Copy, Doublers, Untap, Land Ramp, Cost Reduction, Draw, Life
          if (op.op === "blink-flicker") blinkEngines.push({ rec, opIdx, op });
          if (op.op === "copy-permanent") copyPermanentOps.push({ rec, opIdx, op });
          if (op.op === "copy-spell") copySpellOps.push({ rec, opIdx, op });
          if (op.op === "replacement-doubler") doublers.push({ rec, opIdx, op });
          // Stage 4d: Damage & Mana multipliers + repeatable damage sources
          if (
            op.forgeVerb === "R:DamageDone" &&
            (op.op === "replacement-doubler" ||
              /\b(?:double|twice|triple|three times)\b/i.test(
                `${op.statement} ${ab.description ?? ""}`,
              )) &&
            !isOpponentOnlySelector(op.selector)
          ) {
            damageMultipliers.push({
              rec,
              opIdx,
              statement: ab.description ?? op.statement,
            });
          }
          if (
            op.forgeVerb === "R:ProduceMana" &&
            (op.op === "replacement-doubler" ||
              /\b(?:double|twice|triple|three times|additional)\b/i.test(
                `${op.statement} ${ab.description ?? ""}`,
              ))
          ) {
            manaMultipliers.push({
              rec,
              suffix: `instructions/${opIdx}`,
              selector: op.selector,
              statement: ab.description ?? op.statement,
            });
          }
          if (
            op.op === "interaction-damage" &&
            !isOneShot &&
            !ab.costs?.items.some((c) => c.kind === "discard" && c.isSelf) &&
            op.affectedPlayer !== "you"
          ) {
            repeatableDamageSources.push({
              rec,
              opIdx,
              statement: ab.description ?? op.statement,
            });
          }
          if (op.op === "untap") {
            const untapSel = op.selector ?? op.targetSelector;
            const untapText = `${op.statement} ${ab.description ?? ""}`;
            const isExplicitOtherUntap =
              /\buntap\s+(?:up to\s+\w+\s+|all\s+|each\s+|another\s+|target\s+|any number of\s+)(?:tapped\s+)?(?:land|permanent|artifact|creature|nonland)/i.test(
                untapText,
              );
            const isSelfOnlyUntap =
              (untapSel ? isSelfOnlySelector(untapSel) : !isExplicitOtherUntap) ||
              (!untapSel &&
                /\buntap\s+(?:this\b|it\b|equipped\b|enchanted\b)/i.test(untapText) &&
                !isExplicitOtherUntap);
            if (!isSelfOnlyUntap) {
              untappers.push({ rec, opIdx, op });
            }
          }
          if (op.op === "add-mana" && ab.costs?.tapsSelf) {
            tapManaProducers.push({ rec, opIdx, op });
          }
          if (
            op.op === "additional-land-play" ||
            (op.op === "tutor-search" &&
              op.destinationZone === "battlefield" &&
              op.affectedPlayer !== "opponent" &&
              op.affectedPlayer !== "targeted-controller" &&
              forgeSelectorTargetsLandsOnly(op.selector))
          ) {
            landRampSuppliers.push({ rec, opIdx, op });
          }
          if (
            op.op === "cost-reduction" &&
            op.selector &&
            !isSelfOnlySelector(op.selector)
          ) {
            costReducers.push({ rec, opIdx, selector: op.selector, statement: op.statement });
          }

          // Stage 4c: Specific persistent static lords (`ab.kind === "static"`, no temporary duration,
          // selector MUST carry subtype / token / keyword specificity; excludes generic anthems & EOT pumps)
          if (
            ab.kind === "static" &&
            (op.op === "pump-modify-pt" ||
              (op.op === "protection-grant" && op.forgeVerb === "S:Continuous:AddKeyword")) &&
            !op.toughnessDelta?.trim().startsWith("-") &&
            !op.powerDelta?.trim().startsWith("-") &&
            (!op.duration || /^permanent$/i.test(op.duration)) &&
            op.selector &&
            !isSelfOnlySelector(op.selector) &&
            !isOpponentOnlySelector(op.selector)
          ) {
            const hasSpecificity = op.selector.anyOf.some(
              (b) =>
                b.perspective !== "opponent" &&
                (b.allOf.some(
                  (p) =>
                    (p.kind === "subtype" && p.operator === "is") ||
                    (p.kind === "token" && p.value === true) ||
                    (p.kind === "keyword" && p.operator === "is"),
                ) ||
                  (dominantCreatureSubtypes.size > 0 &&
                    b.rawQualifiers.some((q) => /^ChosenType$/i.test(q.trim())))),
            );
            if (hasSpecificity) {
              const lordStatement = ab.description ?? op.statement;
              const isConditional =
                op.selector.rawQualifiers.some((q) => /^ChosenType$/i.test(q.trim())) ||
                /\b(?:as long as|if you control|if there are|while|during your turn|unless)\b/i.test(
                  lordStatement,
                );
              staticLords.push({
                rec,
                opIdx,
                selector: op.selector,
                statement: lordStatement,
                isConditional,
              });
            }
          }
          if (
            (op.op === "draw" || op.op === "loot-connive" || op.op === "delayed-card-advantage") &&
            op.affectedPlayer !== "opponent" &&
            op.affectedPlayer !== "targeted-controller"
          ) {
            drawOps.push({ rec, opIdx, op });
          }
          if (
            op.op === "replacement-skip-or-modify" &&
            /\bif you would draw\b/i.test(op.statement)
          ) {
            drawReplacements.push({ rec, opIdx, op });
          }
          if (op.op === "gain-life" || op.op === "drain-life") {
            if (op.affectedPlayer !== "opponent" && op.affectedPlayer !== "targeted-controller") {
              lifeGainers.push({ rec, opIdx, op });
            }
          }
          if (
            op.op === "lose-life" &&
            (op.affectedPlayer === "you" || op.affectedPlayer === "each-player")
          ) {
            const smallLife =
              op.amount?.kind === "constant" && op.amount.value <= 2;
            if (!(isOneShot && smallLife) && !(isFrontLand(fact) && smallLife)) {
              lifeLossSources.push({
                rec,
                suffix: `instructions/${opIdx}`,
                statement: ab.description ?? op.statement,
              });
            }
          }

          // 6. Stage 3: Topdeck / Scry / Surveil / Flash / Opponent-Action signals
          if (op.op === "scry") {
            scryProducers.push({ rec, opIdx, op });
            topdeckManipulators.push({
              rec,
              opIdx,
              statement: op.statement,
              kind: "scry",
            });
          }
          if (op.op === "surveil") {
            surveilProducers.push({ rec, opIdx, op });
            topdeckManipulators.push({
              rec,
              opIdx,
              statement: op.statement,
              kind: "surveil",
            });
          }
          if (
            op.op === "dig-selection" &&
            (op.destinationZone === "top-of-library" ||
              /\bon top of (?:your|their) library\b/i.test(op.statement))
          ) {
            topdeckManipulators.push({
              rec,
              opIdx,
              statement: op.statement,
              kind: "dig-top",
            });
          }
          // Hand/exile -> top of library (e.g. Brainstorm, Sylvan Library, Scroll Rack)
          if (
            op.forgeVerb === "ChangeZone" &&
            op.originZone === "hand" &&
            (op.destinationZone === "library" || op.destinationZone === "top-of-library") &&
            op.affectedPlayer === "you" &&
            /\bon top of (?:your|its owner['’]s) library\b/i.test(
              `${op.statement} ${ab.description ?? ""}`,
            )
          ) {
            topdeckManipulators.push({
              rec,
              opIdx,
              statement: ab.description ?? op.statement,
              kind: "hand-to-top",
            });
          }
          // Note (Stage 0 audit): raw `op.destinationZone === "top-of-library"` had 46.7% precision due to
          // Cultivate/Sunbird's Invocation intermediate moves. Only accept strict single-destination
          // `ChangeZone` library->top-of-library tutors whose ability has NO downstream move to hand/battlefield/graveyard
          // and explicitly states "on top" in Oracle/description.
          if (
            op.op === "tutor-search" &&
            op.forgeVerb === "ChangeZone" &&
            op.destinationZone === "top-of-library" &&
            op.affectedPlayer === "you" &&
            !ops.some(
              (other, j) =>
                j !== opIdx &&
                (other.destinationZone === "hand" ||
                  other.destinationZone === "battlefield" ||
                  other.destinationZone === "graveyard"),
            ) &&
            /\bput (?:that card|those cards|it|them) on top\b/i.test(
              `${op.statement} ${ab.description ?? ""} ${fact.faces[0]?.oracleText ?? ""}`,
            )
          ) {
            topdeckManipulators.push({
              rec,
              opIdx,
              statement: ab.description ?? op.statement,
              kind: "topdeck-tutor",
            });
          }
          if (
            op.op === "cast-or-play-permission" &&
            op.forgeVerb !== "S:CastWithFlash" &&
            (op.originZone === "library" ||
              /\b(?:play lands|cast spells|play cards?)[^.\n]*from the top of your library\b/i.test(
                `${op.statement} ${ab.description ?? ""}`,
              ))
          ) {
            topdeckCastPermissions.push({
              rec,
              opIdx,
              statement: ab.description ?? op.statement,
            });
          }
          if (
            op.amount?.kind === "stat-ref" &&
            op.amount.subject === "remembered" &&
            op.amount.stat === "cmc" &&
            op.op !== "remove-counter" &&
            (ops.some(
              (o) =>
                o.op === "dig-selection" ||
                o.originZone === "library" ||
                /\btop card of your library\b/i.test(`${o.statement} ${ab.description ?? ""}`),
            ) ||
              /\btop card of your library\b/i.test(fact.faces[0]?.oracleText ?? ""))
          ) {
            topdeckCmcPayoffs.push({
              rec,
              opIdx,
              statement: ab.description ?? op.statement,
            });
          }
          if (op.forgeVerb === "S:CastWithFlash") {
            flashGranters.push({ rec, opIdx, statement: op.statement });
          }
          if (
            (op.op === "delayed-card-advantage" &&
              /\bnext end step\b/i.test(`${op.statement} ${ab.description ?? ""}`)) ||
            (op.op === "lose-game" &&
              /\bend step\b/i.test(`${op.statement} ${ab.description ?? ""}`))
          ) {
            flashPayoffs.push({ rec, opIdx, statement: ab.description ?? op.statement });
          }

          // Opponent-action producers & static/replacement payoffs
          if (
            op.op === "draw" &&
            (op.affectedPlayer === "opponent" ||
              op.affectedPlayer === "each-player" ||
              /\b(?:each player draws|each opponent draws|target opponent (?:may )?draws?|you and target opponent each draw|two target players each draw)\b/i.test(
                `${op.statement} ${ab.description ?? ""}`,
              ))
          ) {
            oppDrawEnablers.push({ rec, opIdx, statement: ab.description ?? op.statement });
          }
          if (
            op.op === "tutor-search" &&
            (op.affectedPlayer === "opponent" ||
              op.affectedPlayer === "each-player" ||
              /\b(?:each of them searches|its controller may search|target opponent.*searches their library)\b/i.test(
                `${op.statement} ${ab.description ?? ""}`,
              ))
          ) {
            oppSearchEnablers.push({ rec, opIdx, statement: ab.description ?? op.statement });
          }
          if (
            op.op === "discard" &&
            (op.affectedPlayer === "opponent" ||
              op.affectedPlayer === "each-player" ||
              /\b(?:each player discards|each opponent discards|target opponent discards)\b/i.test(
                `${op.statement} ${ab.description ?? ""}`,
              ))
          ) {
            oppDiscardEnablers.push({ rec, opIdx, statement: ab.description ?? op.statement });
          }
          if (
            (op.forgeVerb === "S:CantDraw" || op.forgeVerb === "R:Draw") &&
            /\bopponent/i.test(`${op.statement} ${ab.description ?? ""}`)
          ) {
            oppDrawPayoffs.push({
              rec,
              suffix: `instructions/${opIdx}`,
              statement: ab.description ?? op.statement,
            });
          }
          if (
            (op.forgeVerb === "R:Moved" || op.forgeVerb === "S:Continuous") &&
            /\bopponents?[^.\n]*searching their librar/i.test(
              `${op.statement} ${ab.description ?? ""}`,
            )
          ) {
            oppSearchPayoffs.push({
              rec,
              suffix: `instructions/${opIdx}`,
              statement: ab.description ?? op.statement,
            });
          }
        });
      }
    }
  }

  return {
    effectiveFacts,
    factById,
    permanentCards,
    spellCards,
    creatureCards,
    planeswalkerCards,
    sagaCards,
    tappedLands,
    records,
    oneShotDefIds,
    oncePerTurnDefIds,
    synthEntries,
    tokenProducers,
    sacOutlets,
    etbTriggers,
    selfEtbPermanents,
    castTriggers,
    ltbTriggers,
    selfBounceEngines,
    exileCastEnablers,
    gyCastEnablers,
    diesTriggers,
    selfDiesPermanents,
    attackTriggers,
    repeatableDamageSources,
    damageMultipliers,
    manaMultipliers,
    counterProducers,
    counterPayoffs,
    counterRemovers,
    gyConsumers,
    gySuppliers,
    blinkEngines,
    copyPermanentOps,
    copySpellOps,
    doublers,
    untappers,
    tapManaProducers,
    landRampSuppliers,
    landfallTriggers,
    drawOps,
    drawReplacements,
    drawTriggers,
    lifeGainers,
    lifeLossSources,
    lifeGainedTriggers,
    lifeLostTriggers,
    discardEnablers,
    discardTriggers,
    cyclingCards,
    cycledTriggers,
    countPayoffs,
    costReducers,
    entryUntappers,
    staticLords,
    dominantCreatureSubtypes,
    scryProducers,
    surveilProducers,
    topdeckManipulators,
    topdeckCastPermissions,
    miracleCards,
    topdeckCmcPayoffs,
    scryTriggers,
    surveilTriggers,
    flashGranters,
    flashPayoffs,
    oppDrawEnablers,
    oppSearchEnablers,
    oppDiscardEnablers,
    oppDrawPayoffs,
    oppSearchPayoffs,
    oppDiscardPayoffs,
  };
}
