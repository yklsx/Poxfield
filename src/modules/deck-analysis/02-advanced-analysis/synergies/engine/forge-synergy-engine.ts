/**
 * Native Wave 2 `S-21` deterministic synergy & anti-synergy engine consuming `ForgeCardIR@1`.
 *
 * Directly exploits structured Forge IR signals lost by the legacy `@12` compatibility adapter:
 * - `ForgeTokenSpec` (exact token cardTypes, subtypes, power/toughness, mana production)
 * - `ForgeCountExpr` (`Count$Valid`, `Devotion`, `CardCounters`) for scaling `count-support`
 * - `ForgeParsedCost` (`sacrifice`, `remove-counters` including `RemoveAnyCounter`, free repeatable outlets)
 * - `K:ETBReplacement` (`Tayam` AddExtraCounter) & native `ForgeLoweredTrigger` events
 * - `recursion-reanimate`, `blink-flicker`, `replacement-doubler`, and symmetric Stax/GY-hate anti-synergies.
 *
 * Reuses `synthesizeChainsAndAnchors` + `scoreMechanismRelationsV2` verbatim so `MechanismsV2@1`
 * contracts, scoring, chains, loops, and anchors remain 100% compatible with M2/M3/M4.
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
import {
  evaluateForgeSelectorPool,
  forgeSelectorTargetsLandsOnly,
  matchesForgeSelectorOnCard,
} from "@/modules/data-foundation/forge-compiler/forge-selector-evaluator";
import type { RoleAwareBasicHandoff as BasicAnalysisHandoffV7 } from "../../../01-basic-analysis/basic-v2";
import {
  MECHANISM_POLICY_V2,
  endpointSchema,
  mechanismRelationV2Schema,
  type IndexedAbility,
  type MechanismEngineContext,
  type MechanismFamilyV2,
  type MechanismsV2,
} from "./mechanism-contracts";
import { synthesizeChainsAndAnchors } from "./chain-and-anchor-synthesis";

function flattenOps(ops: readonly ForgeLoweredOperation[]): ForgeLoweredOperation[] {
  const out: ForgeLoweredOperation[] = [];
  for (const op of ops) {
    out.push(op);
    if (op.subOps && op.subOps.length > 0) {
      out.push(...flattenOps(op.subOps));
    }
  }
  return out;
}

function isSelfOnlySelector(sel: ForgeSelectorAst | undefined): boolean {
  if (!sel || sel.anyOf.length === 0) return false;
  return sel.anyOf.every((b) =>
    b.allOf.some((p) => p.kind === "source-relation" && p.value === "source"),
  );
}

function isOpponentOnlySelector(sel: ForgeSelectorAst | undefined): boolean {
  if (!sel || sel.anyOf.length === 0) return false;
  return sel.anyOf.every((b) => b.perspective === "opponent");
}

function isPermanentFact(fact: CardFactProfile): boolean {
  const types = fact.faces[0]?.cardTypes ?? [];
  return ["Artifact", "Battle", "Creature", "Enchantment", "Land", "Planeswalker"].some((t) =>
    types.includes(t),
  );
}

function isFrontLand(fact: CardFactProfile): boolean {
  return fact.faces[0]?.cardTypes.includes("Land") ?? false;
}

function isOneShotForgeAbility(ab: ForgeLoweredAbility, fact: CardFactProfile): boolean {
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

/**
 * Check whether a `ForgeTokenSpec` matches a `ForgeSelectorAst` (zero English regex guessing!).
 */
function tokenSpecMatchesSelector(
  spec: ForgeTokenSpec,
  selector: ForgeSelectorAst | undefined,
): boolean {
  if (!selector || selector.anyOf.length === 0) return true;
  for (const branch of selector.anyOf) {
    if (branch.perspective === "opponent") continue;
    let branchOk = true;
    for (const pred of branch.allOf) {
      if (pred.kind === "any-object") continue;
      if (pred.kind === "token") {
        if (!pred.value) {
          branchOk = false;
          break;
        }
      } else if (pred.kind === "object-kind") {
        const isPerm = spec.cardTypes.some((t) =>
          ["Artifact", "Creature", "Enchantment", "Land", "Planeswalker", "Battle"].includes(t),
        );
        const match = pred.value === "permanent" ? isPerm : pred.value === "card";
        if (pred.operator === "is" ? !match : match) {
          branchOk = false;
          break;
        }
      } else if (pred.kind === "card-type") {
        const has = spec.cardTypes.includes(pred.value);
        if (pred.operator === "is" ? !has : has) {
          branchOk = false;
          break;
        }
      } else if (pred.kind === "subtype") {
        const has = spec.subtypes.some((s) => s.toLowerCase() === pred.value.toLowerCase());
        if (pred.operator === "is" ? !has : has) {
          branchOk = false;
          break;
        }
      } else if (pred.kind === "color") {
        const has =
          pred.value === "C"
            ? spec.colors.length === 0
            : pred.value === "Multi"
              ? spec.colors.length >= 2
              : spec.colors.includes(pred.value);
        if (pred.operator === "is" ? !has : has) {
          branchOk = false;
          break;
        }
      } else if (pred.kind === "numeric") {
        if (pred.field === "power" && spec.power !== null && /^-?\d+$/.test(spec.power)) {
          const p = Number.parseInt(spec.power, 10);
          const ok =
            pred.comparison === "eq"
              ? p === pred.value
              : pred.comparison === "lt"
                ? p < pred.value
                : pred.comparison === "lte"
                  ? p <= pred.value
                  : pred.comparison === "gt"
                    ? p > pred.value
                    : p >= pred.value;
          if (!ok) {
            branchOk = false;
            break;
          }
        }
      }
    }
    if (branchOk) return true;
  }
  return false;
}

type ForgeAbilityRecord = {
  fact: CardFactProfile;
  ir: ForgeCardIR;
  ab: ForgeLoweredAbility;
  ops: ForgeLoweredOperation[];
  abIdx: number;
  definitionId: string;
  pointer: string;
  isOneShot: boolean;
};

/**
 * Build `MechanismsV2@1` natively from `ForgeCardIR@1` + `BasicAnalysisHandoff@9`.
 */
export function buildMechanismsFromForgeIR(
  basic: BasicAnalysisHandoffV7,
  forgeCardsByOracle: ReadonlyMap<string, ForgeCardIR>,
): MechanismsV2 {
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

  // Comparison & relation budgets + deduplication (identical contract to legacy engine)
  let comparisons = 0;
  const spend = () => {
    if (++comparisons > MECHANISM_POLICY_V2.comparisons) {
      throw new Error("Mechanism v2 comparison budget exceeded.");
    }
  };

  const TIER_RANK: Record<"unconditional" | "conditional" | "contested", number> = {
    unconditional: 3,
    conditional: 2,
    contested: 1,
  };
  const endpointRichness = (
    from: z.infer<typeof endpointSchema>,
    to: z.infer<typeof endpointSchema>,
  ): number => (from.definitionId !== null ? 2 : 0) + (to.definitionId !== null ? 2 : 0);

  const relationsByPair = new Map<string, z.infer<typeof mechanismRelationV2Schema>>();
  const addRelation = (params: {
    family: MechanismFamilyV2;
    polarity: "synergy" | "anti-synergy";
    reliabilityTier: "unconditional" | "conditional" | "contested";
    from: z.infer<typeof endpointSchema>;
    to: z.infer<typeof endpointSchema>;
    objectOracleIds: string[];
    conditions: string[];
    event: string;
  }) => {
    spend();
    if (params.from.oracleId === params.to.oracleId) return;
    if (relationsByPair.size >= MECHANISM_POLICY_V2.relations) return;
    const pairKey = `${params.family}|${params.polarity}|${params.from.oracleId}|${params.to.oracleId}`;
    const existing = relationsByPair.get(pairKey);

    let chosenTier = params.reliabilityTier;
    let chosenFrom = params.from;
    let chosenTo = params.to;
    let chosenEvent = params.event;
    let mergedObjects = params.objectOracleIds;
    let mergedConditions = params.conditions;

    if (existing) {
      mergedObjects = [...existing.objectOracleIds, ...params.objectOracleIds];
      mergedConditions = [...existing.conditions, ...params.conditions];
      const existingTierRank = TIER_RANK[existing.reliabilityTier];
      const incomingTierRank = TIER_RANK[params.reliabilityTier];
      const existingRich = endpointRichness(existing.from, existing.to);
      const incomingRich = endpointRichness(params.from, params.to);
      let keepExisting = true;
      if (incomingTierRank !== existingTierRank) {
        keepExisting = existingTierRank > incomingTierRank;
      } else if (incomingRich !== existingRich) {
        keepExisting = existingRich > incomingRich;
      } else {
        const existingTie = `${existing.event}|${existing.from.pointer}|${existing.to.pointer}`;
        const incomingTie = `${params.event}|${params.from.pointer}|${params.to.pointer}`;
        keepExisting = existingTie.localeCompare(incomingTie) <= 0;
      }
      if (keepExisting) {
        chosenTier = existing.reliabilityTier;
        chosenFrom = existing.from;
        chosenTo = existing.to;
        chosenEvent = existing.event;
      }
    }

    const objectOracleIds = [...new Set(mergedObjects)].sort();
    const conditions = [...new Set(mergedConditions)].sort();
    const equivalenceKey = hash({
      family: params.family,
      polarity: params.polarity,
      to: chosenTo,
      event: chosenEvent,
    });
    const relationId = `mechanism-edge-v2:${hash({
      family: params.family,
      polarity: params.polarity,
      from: chosenFrom,
      to: chosenTo,
      objectOracleIds,
      event: chosenEvent,
    })}`;
    relationsByPair.set(pairKey, {
      relationId,
      family: params.family,
      polarity: params.polarity,
      reliabilityTier: chosenTier,
      from: chosenFrom,
      to: chosenTo,
      objectOracleIds,
      conditions,
      event: chosenEvent,
      equivalenceKey,
    });
  };

  const cardEnd = (fact: CardFactProfile) => ({
    oracleId: fact.oracleId,
    definitionId: null,
    pointer: "/faces/0/typeLine",
  });
  const abEnd = (rec: ForgeAbilityRecord, suffix: string) => ({
    oracleId: rec.fact.oracleId,
    definitionId: rec.definitionId,
    pointer: `${rec.pointer}/${suffix}`,
  });

  // ---------- Phase 1: Single-pass native ForgeCardIR@1 indexing ----------
  const records: ForgeAbilityRecord[] = [];
  const oneShotDefIds = new Set<string>();
  const synthEntries: IndexedAbility[] = [];

  type TokenProducerRec = { rec: ForgeAbilityRecord; opIdx: number; op: ForgeLoweredOperation; specs: ForgeTokenSpec[] };
  type SacOutletRec = { rec: ForgeAbilityRecord; costIdx: number; selector: ForgeSelectorAst; isFreeRepeatable: boolean };
  type CounterProducerRec = { rec: ForgeAbilityRecord; opIdx: number; op: ForgeLoweredOperation; counterType: string | null; isWildcard: boolean };
  type CounterPayoffRec = { rec: ForgeAbilityRecord; suffix: string; statement: string; counterType: string | null; isRepeatableCost: boolean };
  type GyConsumerRec = { rec: ForgeAbilityRecord; opIdx: number; op: ForgeLoweredOperation };
  type GySupplierRec = { rec: ForgeAbilityRecord; suffix: string; statement: string; kind: "mill" | "discard" | "entomb" | "sacrifice" };

  const tokenProducers: TokenProducerRec[] = [];
  const sacOutlets: SacOutletRec[] = [];
  const etbTriggers: Array<{ rec: ForgeAbilityRecord; selector: ForgeSelectorAst | undefined; isSelfOnly: boolean; statement: string }> = [];
  const selfEtbPermanents: ForgeAbilityRecord[] = [];
  const castTriggers: Array<{ rec: ForgeAbilityRecord; selector: ForgeSelectorAst | undefined; statement: string }> = [];
  const diesTriggers: Array<{ rec: ForgeAbilityRecord; selector: ForgeSelectorAst | undefined; isSelfOnly: boolean; statement: string }> = [];
  const counterProducers: CounterProducerRec[] = [];
  const counterPayoffs: CounterPayoffRec[] = [];
  const gyConsumers: GyConsumerRec[] = [];
  const gySuppliers: GySupplierRec[] = [];
  const blinkEngines: Array<{ rec: ForgeAbilityRecord; opIdx: number; op: ForgeLoweredOperation }> = [];
  const copyPermanentOps: Array<{ rec: ForgeAbilityRecord; opIdx: number; op: ForgeLoweredOperation }> = [];
  const copySpellOps: Array<{ rec: ForgeAbilityRecord; opIdx: number; op: ForgeLoweredOperation }> = [];
  const doublers: Array<{ rec: ForgeAbilityRecord; opIdx: number; op: ForgeLoweredOperation }> = [];
  const untappers: Array<{ rec: ForgeAbilityRecord; opIdx: number; op: ForgeLoweredOperation }> = [];
  const tapManaProducers: Array<{ rec: ForgeAbilityRecord; opIdx: number; op: ForgeLoweredOperation }> = [];
  const landRampSuppliers: Array<{ rec: ForgeAbilityRecord; opIdx: number; op: ForgeLoweredOperation }> = [];
  const landfallTriggers: Array<{ rec: ForgeAbilityRecord; statement: string }> = [];
  const drawOps: Array<{ rec: ForgeAbilityRecord; opIdx: number; op: ForgeLoweredOperation }> = [];
  const drawReplacements: Array<{ rec: ForgeAbilityRecord; opIdx: number; op: ForgeLoweredOperation }> = [];
  const drawTriggers: Array<{ rec: ForgeAbilityRecord; statement: string }> = [];
  const lifeGainers: Array<{ rec: ForgeAbilityRecord; opIdx: number; op: ForgeLoweredOperation }> = [];
  const lifeTriggers: Array<{ rec: ForgeAbilityRecord; statement: string }> = [];
  const countPayoffs: Array<{ rec: ForgeAbilityRecord; opIdx: number; selector: ForgeSelectorAst; statement: string }> = [];
  const costReducers: Array<{ rec: ForgeAbilityRecord; opIdx: number; selector: ForgeSelectorAst; statement: string }> = [];
  const entryUntappers: Array<{ rec: ForgeAbilityRecord; selectorKind: "land" | "gate"; statement: string }> = [];
  const tappedLands: CardFactProfile[] = [];

  for (const fact of effectiveFacts) {
    const ir = forgeCardsByOracle.get(fact.oracleId);
    const capCard = capCardByOracle.get(fact.oracleId);
    if (!ir) continue;

    if (isFrontLand(fact) && ir.summary.entersTapped) {
      tappedLands.push(fact);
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
              counterPayoffs.push({
                rec,
                suffix: `costs/${costIdx}`,
                statement: ab.description ?? `Remove ${cost.count} ${cost.counterType} counter(s)`,
                counterType: cost.counterType.toUpperCase() === "ANY" ? null : cost.counterType.toUpperCase(),
                isRepeatableCost: ab.kind === "activated",
              });
            } else if (cost.kind === "discard" && !cost.isSelf) {
              gySuppliers.push({
                rec,
                suffix: `costs/${costIdx}`,
                statement: `Discard cost (${cost.selectorRaw})`,
                kind: "discard",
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
                etbTriggers.push({ rec, selector: validCard, isSelfOnly: false, statement: trig.statement });
                if (validCard && forgeSelectorTargetsLandsOnly(validCard)) {
                  landfallTriggers.push({ rec, statement: trig.statement });
                }
              }
            } else if (trig.canonicalEvent === "spell-cast") {
              const isCastLock = ops.some((o) => o.op === "interaction-counterspell");
              if (!isCastLock && !isSelfOnlySelector(validCard)) {
                castTriggers.push({ rec, selector: validCard, statement: trig.statement });
              }
            } else if (trig.canonicalEvent === "dies" || trig.canonicalEvent === "sacrificed") {
              const selfOnly = isSelfOnlySelector(validCard);
              if (!selfOnly) {
                diesTriggers.push({ rec, selector: validCard, isSelfOnly: false, statement: trig.statement });
              }
            } else if (trig.canonicalEvent === "counter-added") {
              counterPayoffs.push({
                rec,
                suffix: "events/0",
                statement: trig.statement,
                counterType: null,
                isRepeatableCost: false,
              });
            } else if (trig.canonicalEvent === "drawn") {
              drawTriggers.push({ rec, statement: trig.statement });
            } else if (trig.canonicalEvent === "life-gained" || trig.canonicalEvent === "life-lost") {
              lifeTriggers.push({ rec, statement: trig.statement });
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
            counterPayoffs.push({
              rec,
              suffix: `instructions/${opIdx}`,
              statement: op.statement || `Scales with ${countExpr.counterType} counters`,
              counterType: countExpr.counterType.toUpperCase(),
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
            tokenProducers.push({ rec, opIdx, op, specs });
          }

          // 3. Counters / Proliferate
          if (op.op === "put-counter" || op.op === "proliferate") {
            const cType = op.op === "proliferate" ? null : (op.counterType?.toUpperCase() ?? null);
            const isNegative = cType === "M1M1" || cType === "OIL" || cType === "STUN";
            if (!isNegative) {
              counterProducers.push({
                rec,
                opIdx,
                op,
                counterType: cType,
                isWildcard: op.op === "proliferate",
              });
            }
          }

          // 4. Recursion / Graveyard supply
          if (
            op.op === "recursion-reanimate" &&
            op.affectedPlayer !== "opponent" &&
            op.affectedPlayer !== "targeted-controller"
          ) {
            gyConsumers.push({ rec, opIdx, op });
          }
          if (op.op === "mill" && op.affectedPlayer !== "opponent") {
            gySuppliers.push({ rec, suffix: `instructions/${opIdx}`, statement: op.statement, kind: "mill" });
          }
          if (op.op === "discard" && op.affectedPlayer === "you") {
            gySuppliers.push({ rec, suffix: `instructions/${opIdx}`, statement: op.statement, kind: "discard" });
          }
          if (
            op.op === "tutor-search" &&
            op.destinationZone === "graveyard" &&
            op.affectedPlayer !== "opponent" &&
            op.affectedPlayer !== "targeted-controller"
          ) {
            gySuppliers.push({ rec, suffix: `instructions/${opIdx}`, statement: op.statement, kind: "entomb" });
          }

          // 5. Blink, Copy, Doublers, Untap, Land Ramp, Cost Reduction, Draw, Life
          if (op.op === "blink-flicker") blinkEngines.push({ rec, opIdx, op });
          if (op.op === "copy-permanent") copyPermanentOps.push({ rec, opIdx, op });
          if (op.op === "copy-spell") copySpellOps.push({ rec, opIdx, op });
          if (op.op === "replacement-doubler") doublers.push({ rec, opIdx, op });
          if (op.op === "untap") untappers.push({ rec, opIdx, op });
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
          if (op.op === "cost-reduction" && op.selector && !isSelfOnlySelector(op.selector)) {
            costReducers.push({ rec, opIdx, selector: op.selector, statement: op.statement });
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
        });
      }
    }
  }

  // ---------- Phase 2: Native Synergy Family Edge Generation ----------

  // 2.1 Cast triggers -> matching spell cards
  for (const trig of castTriggers) {
    const matching = trig.selector
      ? evaluateForgeSelectorPool(trig.selector, spellCards, {
          sourceOracleId: trig.rec.fact.oracleId,
          zone: "stack",
        }).matchingOracleIds
      : spellCards.map((c) => c.oracleId);
    for (const targetId of matching) {
      const target = factById.get(targetId);
      if (!target) continue;
      addRelation({
        family: "cast-trigger",
        polarity: "synergy",
        reliabilityTier: "unconditional",
        from: cardEnd(target),
        to: abEnd(trig.rec, "events/0"),
        objectOracleIds: [target.oracleId, trig.rec.fact.oracleId],
        conditions: [trig.statement],
        event: "spell-cast",
      });
    }
  }

  // 2.2 ETB triggers & K:ETBReplacement (e.g. Tayam!) -> matching permanent cards + matching ForgeTokenSpec producers!
  for (const trig of etbTriggers) {
    const matching = trig.selector
      ? evaluateForgeSelectorPool(trig.selector, permanentCards, {
          sourceOracleId: trig.rec.fact.oracleId,
          zone: "battlefield",
        }).matchingOracleIds
      : permanentCards.map((c) => c.oracleId);
    for (const targetId of matching) {
      const target = factById.get(targetId);
      if (!target) continue;
      addRelation({
        family: "enter-trigger",
        polarity: "synergy",
        reliabilityTier: "unconditional",
        from: cardEnd(target),
        to: abEnd(trig.rec, "events/0"),
        objectOracleIds: [target.oracleId, trig.rec.fact.oracleId],
        conditions: [trig.statement],
        event: "enter-battlefield",
      });
    }
    // Native ForgeTokenSpec -> ETB payoff (`token-to-payoff`)!
    for (const tp of tokenProducers) {
      if (tp.specs.some((spec) => tokenSpecMatchesSelector(spec, trig.selector))) {
        addRelation({
          family: "token-to-payoff",
          polarity: "synergy",
          reliabilityTier: "unconditional",
          from: abEnd(tp.rec, `instructions/${tp.opIdx}`),
          to: abEnd(trig.rec, "events/0"),
          objectOracleIds: [tp.rec.fact.oracleId, trig.rec.fact.oracleId],
          conditions: [
            `Tokens (${tp.specs.map((s) => s.name).join(", ")}) trigger ${trig.statement}`,
          ],
          event: "token-enters-battlefield",
        });
      }
    }
  }

  // 2.3 Dies triggers -> matching permanents + sacrifice outlets + matching ForgeTokenSpec producers!
  for (const trig of diesTriggers) {
    const matching = trig.selector
      ? evaluateForgeSelectorPool(trig.selector, permanentCards, {
          sourceOracleId: trig.rec.fact.oracleId,
          zone: "battlefield",
        }).matchingOracleIds
      : creatureCards.map((c) => c.oracleId);
    for (const targetId of matching.slice(0, 45)) {
      const target = factById.get(targetId);
      if (!target) continue;
      addRelation({
        family: "dies-trigger",
        polarity: "synergy",
        reliabilityTier: "conditional",
        from: cardEnd(target),
        to: abEnd(trig.rec, "events/0"),
        objectOracleIds: [target.oracleId, trig.rec.fact.oracleId],
        conditions: [trig.statement],
        event: "dies",
      });
    }
    for (const sac of sacOutlets) {
      addRelation({
        family: "dies-trigger",
        polarity: "synergy",
        reliabilityTier: sac.isFreeRepeatable ? "unconditional" : "conditional",
        from: abEnd(sac.rec, `costs/${sac.costIdx}`),
        to: abEnd(trig.rec, "events/0"),
        objectOracleIds: [sac.rec.fact.oracleId, trig.rec.fact.oracleId],
        conditions: [trig.statement],
        event: "sacrifice-triggers-dies",
      });
    }
    for (const tp of tokenProducers) {
      if (tp.specs.some((spec) => tokenSpecMatchesSelector(spec, trig.selector))) {
        addRelation({
          family: "token-to-payoff",
          polarity: "synergy",
          reliabilityTier: "conditional",
          from: abEnd(tp.rec, `instructions/${tp.opIdx}`),
          to: abEnd(trig.rec, "events/0"),
          objectOracleIds: [tp.rec.fact.oracleId, trig.rec.fact.oracleId],
          conditions: [
            `Tokens (${tp.specs.map((s) => s.name).join(", ")}) feed ${trig.statement}`,
          ],
          event: "token-triggers-dies",
        });
      }
    }
  }

  // 2.4 Token-to-Sacrifice (exact ForgeTokenSpec matching -> sacrifice outlets!)
  for (const tp of tokenProducers) {
    for (const sac of sacOutlets) {
      if (tp.specs.some((spec) => tokenSpecMatchesSelector(spec, sac.selector))) {
        addRelation({
          family: "token-to-sacrifice",
          polarity: "synergy",
          reliabilityTier: sac.isFreeRepeatable ? "unconditional" : "conditional",
          from: abEnd(tp.rec, `instructions/${tp.opIdx}`),
          to: abEnd(sac.rec, `costs/${sac.costIdx}`),
          objectOracleIds: [tp.rec.fact.oracleId, sac.rec.fact.oracleId],
          conditions: [
            `Token fodder (${tp.specs.map((s) => s.name).join(", ")}) feeds sacrifice outlet`,
          ],
          event: "token-feeds-sacrifice",
        });
      }
    }
  }

  // 2.5 Zone-Supply (mill / discard / entomb / sac -> native recursion-reanimate!)
  for (const sup of gySuppliers) {
    for (const cons of gyConsumers) {
      addRelation({
        family: "zone-supply",
        polarity: "synergy",
        reliabilityTier: sup.kind === "mill" || sup.kind === "entomb" ? "unconditional" : "conditional",
        from: abEnd(sup.rec, sup.suffix),
        to: abEnd(cons.rec, `instructions/${cons.opIdx}`),
        objectOracleIds: [sup.rec.fact.oracleId, cons.rec.fact.oracleId],
        conditions: [sup.statement, cons.op.statement],
        event: `${sup.kind}-supplies-graveyard`,
      });
    }
  }

  // 2.6 Counter Synergy (native put-counter / proliferate / K:ETBReplacement -> counter-added / RemoveAnyCounter / planeswalkers!)
  for (const cp of counterProducers) {
    for (const payoff of counterPayoffs) {
      if (cp.rec.fact.oracleId === payoff.rec.fact.oracleId) continue;
      if (
        !cp.isWildcard &&
        cp.counterType &&
        payoff.counterType &&
        cp.counterType !== payoff.counterType
      ) {
        continue;
      }
      addRelation({
        family: "counter-synergy",
        polarity: "synergy",
        reliabilityTier: payoff.isRepeatableCost ? "unconditional" : "conditional",
        from: abEnd(cp.rec, `instructions/${cp.opIdx}`),
        to: abEnd(payoff.rec, payoff.suffix),
        objectOracleIds: [cp.rec.fact.oracleId, payoff.rec.fact.oracleId],
        conditions: [cp.op.statement, payoff.statement],
        event: cp.isWildcard ? "proliferate-feeds-counter-payoff" : "counter-feeds-payoff",
      });
    }
    if (cp.isWildcard) {
      for (const pw of planeswalkerCards) {
        addRelation({
          family: "counter-synergy",
          polarity: "synergy",
          reliabilityTier: "unconditional",
          from: abEnd(cp.rec, `instructions/${cp.opIdx}`),
          to: cardEnd(pw),
          objectOracleIds: [cp.rec.fact.oracleId, pw.oracleId],
          conditions: ["Proliferate increases planeswalker loyalty"],
          event: "proliferate-loyalty",
        });
      }
    }
  }

  // 2.7 Count Support (native ForgeCountExpr `Count$Valid ...` -> matching deck cards!)
  for (const cp of countPayoffs) {
    const matching = evaluateForgeSelectorPool(cp.selector, effectiveFacts, {
      sourceOracleId: cp.rec.fact.oracleId,
      zone: "battlefield",
    }).matchingOracleIds;
    for (const id of matching) {
      const target = factById.get(id);
      if (!target) continue;
      addRelation({
        family: "count-support",
        polarity: "synergy",
        reliabilityTier: "unconditional",
        from: cardEnd(target),
        to: abEnd(cp.rec, `instructions/${cp.opIdx}`),
        objectOracleIds: [target.oracleId, cp.rec.fact.oracleId],
        conditions: [cp.statement],
        event: "scales-object-count",
      });
    }
    // Native ForgeTokenSpec -> scaling count payoffs (`token-to-payoff`, e.g., token generators scaling creature/permanent counts)
    for (const tp of tokenProducers) {
      if (tp.specs.some((spec) => tokenSpecMatchesSelector(spec, cp.selector))) {
        addRelation({
          family: "token-to-payoff",
          polarity: "synergy",
          reliabilityTier: "conditional",
          from: abEnd(tp.rec, `instructions/${tp.opIdx}`),
          to: abEnd(cp.rec, `instructions/${cp.opIdx}`),
          objectOracleIds: [tp.rec.fact.oracleId, cp.rec.fact.oracleId],
          conditions: [
            `Tokens (${tp.specs.map((s) => s.name).join(", ")}) scale ${cp.statement}`,
          ],
          event: "token-scales-count",
        });
      }
    }
  }

  // 2.8 Flicker / Blink -> self-ETB permanents
  for (const blink of blinkEngines) {
    for (const etbPerm of selfEtbPermanents) {
      if (blink.op.selector) {
        const match = matchesForgeSelectorOnCard(blink.op.selector, etbPerm.fact, {
          zone: "battlefield",
          sourceOracleId: blink.rec.fact.oracleId,
        });
        if (match === false) continue;
      }
      addRelation({
        family: "flicker-etb-synergy",
        polarity: "synergy",
        reliabilityTier: "unconditional",
        from: abEnd(blink.rec, `instructions/${blink.opIdx}`),
        to: abEnd(etbPerm, "events/0"),
        objectOracleIds: [blink.rec.fact.oracleId, etbPerm.fact.oracleId],
        conditions: [blink.op.statement, etbPerm.ab.description ?? "Self ETB trigger"],
        event: "flicker-retriggers-etb",
      });
    }
  }

  // 2.9 Copy Permanent -> self-ETB permanents; Copy Spell -> Instants/Sorceries
  for (const cp of copyPermanentOps) {
    for (const etbPerm of selfEtbPermanents) {
      addRelation({
        family: "copy-enter",
        polarity: "synergy",
        reliabilityTier: "conditional",
        from: abEnd(cp.rec, `instructions/${cp.opIdx}`),
        to: abEnd(etbPerm, "events/0"),
        objectOracleIds: [cp.rec.fact.oracleId, etbPerm.fact.oracleId],
        conditions: [cp.op.statement],
        event: "copy-triggers-etb",
      });
    }
  }
  const instantSorceryCards = spellCards.filter(
    (f) => f.faces[0]?.cardTypes.includes("Instant") || f.faces[0]?.cardTypes.includes("Sorcery"),
  );
  for (const cs of copySpellOps) {
    for (const sp of instantSorceryCards.slice(0, 30)) {
      addRelation({
        family: "copy-recovery",
        polarity: "synergy",
        reliabilityTier: "conditional",
        from: abEnd(cs.rec, `instructions/${cs.opIdx}`),
        to: cardEnd(sp),
        objectOracleIds: [cs.rec.fact.oracleId, sp.oracleId],
        conditions: [cs.op.statement],
        event: "copy-spell",
      });
    }
  }

  // 2.10 Doublers (`Panharmonicon`, `Doubling Season`, `Anointed Procession`)
  for (const dbl of doublers) {
    const stmt = dbl.op.statement.toLowerCase();
    if (/token/.test(stmt)) {
      for (const tp of tokenProducers) {
        addRelation({
          family: "multiplier-synergy",
          polarity: "synergy",
          reliabilityTier: "unconditional",
          from: abEnd(tp.rec, `instructions/${tp.opIdx}`),
          to: abEnd(dbl.rec, `instructions/${dbl.opIdx}`),
          objectOracleIds: [tp.rec.fact.oracleId, dbl.rec.fact.oracleId],
          conditions: [dbl.op.statement],
          event: "doubles-tokens",
        });
      }
    } else if (/counter/.test(stmt)) {
      for (const cp of counterProducers) {
        addRelation({
          family: "multiplier-synergy",
          polarity: "synergy",
          reliabilityTier: "unconditional",
          from: abEnd(cp.rec, `instructions/${cp.opIdx}`),
          to: abEnd(dbl.rec, `instructions/${dbl.opIdx}`),
          objectOracleIds: [cp.rec.fact.oracleId, dbl.rec.fact.oracleId],
          conditions: [dbl.op.statement],
          event: "doubles-counters",
        });
      }
    } else if (/trigger|additional time|panharmonicon/.test(stmt) || dbl.op.forgeVerb === "S:Panharmonicon") {
      for (const etbPerm of selfEtbPermanents) {
        addRelation({
          family: "trigger-or-activation-multiplier",
          polarity: "synergy",
          reliabilityTier: "unconditional",
          from: abEnd(etbPerm, "events/0"),
          to: abEnd(dbl.rec, `instructions/${dbl.opIdx}`),
          objectOracleIds: [etbPerm.fact.oracleId, dbl.rec.fact.oracleId],
          conditions: [dbl.op.statement],
          event: "doubles-etb-triggers",
        });
      }
    }
  }

  // 2.11 Untap -> tap-activated mana producers (untap-ramp-synergy)
  for (const u of untappers) {
    for (const prod of tapManaProducers) {
      if (u.op.selector) {
        const match = matchesForgeSelectorOnCard(u.op.selector, prod.rec.fact, {
          zone: "battlefield",
          sourceOracleId: u.rec.fact.oracleId,
        });
        if (match === false) continue;
      }
      addRelation({
        family: "untap-ramp-synergy",
        polarity: "synergy",
        reliabilityTier: "conditional",
        from: abEnd(u.rec, `instructions/${u.opIdx}`),
        to: abEnd(prod.rec, `instructions/${prod.opIdx}`),
        objectOracleIds: [u.rec.fact.oracleId, prod.rec.fact.oracleId],
        conditions: [u.op.statement, prod.op.statement],
        event: "untaps-mana-producer",
      });
    }
  }

  // 2.12 Landfall supply, Cost reductions, Draw/Life payoffs, Draw replacements, Entry untappers, Payment support
  for (const sup of landRampSuppliers) {
    for (const lf of landfallTriggers) {
      addRelation({
        family: "landfall-supply",
        polarity: "synergy",
        reliabilityTier: "unconditional",
        from: abEnd(sup.rec, `instructions/${sup.opIdx}`),
        to: abEnd(lf.rec, "events/0"),
        objectOracleIds: [sup.rec.fact.oracleId, lf.rec.fact.oracleId],
        conditions: [sup.op.statement, lf.statement],
        event: "land-ramp-supply",
      });
    }
  }
  for (const red of costReducers) {
    const matching = evaluateForgeSelectorPool(red.selector, spellCards, {
      sourceOracleId: red.rec.fact.oracleId,
      zone: "stack",
    }).matchingOracleIds;
    for (const id of matching) {
      const sp = factById.get(id);
      if (!sp) continue;
      addRelation({
        family: "cost-reduction-synergy",
        polarity: "synergy",
        reliabilityTier: "unconditional",
        from: abEnd(red.rec, `instructions/${red.opIdx}`),
        to: cardEnd(sp),
        objectOracleIds: [red.rec.fact.oracleId, sp.oracleId],
        conditions: [red.statement],
        event: "reduces-spell-cost",
      });
    }
  }
  for (const d of drawOps) {
    for (const dt of drawTriggers) {
      addRelation({
        family: "draw-or-life-payoff",
        polarity: "synergy",
        reliabilityTier: "conditional",
        from: abEnd(d.rec, `instructions/${d.opIdx}`),
        to: abEnd(dt.rec, "events/0"),
        objectOracleIds: [d.rec.fact.oracleId, dt.rec.fact.oracleId],
        conditions: [dt.statement],
        event: "draw-triggers-payoff",
      });
    }
    for (const dr of drawReplacements) {
      addRelation({
        family: "draw-replacement",
        polarity: "synergy",
        reliabilityTier: "conditional",
        from: abEnd(d.rec, `instructions/${d.opIdx}`),
        to: abEnd(dr.rec, `instructions/${dr.opIdx}`),
        objectOracleIds: [d.rec.fact.oracleId, dr.rec.fact.oracleId],
        conditions: [dr.op.statement],
        event: "would-draw",
      });
    }
  }
  for (const lg of lifeGainers) {
    for (const lt of lifeTriggers) {
      addRelation({
        family: "draw-or-life-payoff",
        polarity: "synergy",
        reliabilityTier: "conditional",
        from: abEnd(lg.rec, `instructions/${lg.opIdx}`),
        to: abEnd(lt.rec, "events/0"),
        objectOracleIds: [lg.rec.fact.oracleId, lt.rec.fact.oracleId],
        conditions: [lt.statement],
        event: "life-triggers-payoff",
      });
    }
  }
  for (const eu of entryUntappers) {
    for (const tl of tappedLands) {
      if (eu.selectorKind === "gate" && !tl.faces[0]?.subtypes.includes("Gate")) continue;
      addRelation({
        family: "entry-replacement",
        polarity: "synergy",
        reliabilityTier: "unconditional",
        from: abEnd(eu.rec, "instructions/0"),
        to: cardEnd(tl),
        objectOracleIds: [eu.rec.fact.oracleId, tl.oracleId],
        conditions: [eu.statement],
        event: "untaps-entering-land",
      });
    }
  }

  // Payment support:
  // (a) Eligible permanents feeding non-self sacrifice outlets (`sacrifice-payment`)
  for (const sac of sacOutlets) {
    const eligibleIds = sac.selector
      ? evaluateForgeSelectorPool(sac.selector, permanentCards, {
          sourceOracleId: sac.rec.fact.oracleId,
          zone: "battlefield",
        }).matchingOracleIds
      : creatureCards.map((c) => c.oracleId);
    for (const id of eligibleIds.slice(0, 40)) {
      const fodder = factById.get(id);
      if (!fodder) continue;
      addRelation({
        family: "payment-support",
        polarity: "synergy",
        reliabilityTier: sac.isFreeRepeatable ? "conditional" : "conditional",
        from: cardEnd(fodder),
        to: abEnd(sac.rec, `costs/${sac.costIdx}`),
        objectOracleIds: [fodder.oracleId, sac.rec.fact.oracleId],
        conditions: [sac.rec.ab.description ?? "Eligible permanent feeds sacrifice cost"],
        event: "sacrifice-payment",
      });
    }
  }

  // (b) Strong mana producers (>=2 net mana or multi-color ramp) -> expensive spells (MV >= 5), X-spells, or repeatable mana-hungry activated outlets (>=3 mana)
  const heavySpells = spellCards.filter(
    (f) => f.manaValue >= 5 || f.faces.some((face) => face.hasVariableMana),
  );
  const manaHungryOutlets = records.filter(
    (rec) =>
      rec.ab.kind === "activated" &&
      !rec.ab.isManaAbility &&
      !rec.ab.costs?.sacrificesSelf &&
      ((rec.ab.costs?.totalManaValue ?? 0) >= 3 ||
        (rec.ab.costs?.items.some((c) => c.kind === "mana" && c.hasX) ?? false)),
  );
  for (const prod of basic.capabilityFeatures.manaProducers) {
    if (prod.netManaAmount < 2 && prod.producedColors.length < 2) continue;
    const prodFact = factById.get(prod.oracleId);
    if (!prodFact) continue;
    for (const sp of heavySpells) {
      addRelation({
        family: "payment-support",
        polarity: "synergy",
        reliabilityTier: "conditional",
        from: cardEnd(prodFact),
        to: cardEnd(sp),
        objectOracleIds: [prodFact.oracleId, sp.oracleId],
        conditions: [
          sp.faces.some((face) => face.hasVariableMana)
            ? "Ramp scales X-cost spell"
            : `Ramp accelerates high-MV spell (MV ${sp.manaValue})`,
        ],
        event: "accelerates-casting",
      });
    }
    for (const outlet of manaHungryOutlets) {
      addRelation({
        family: "payment-support",
        polarity: "synergy",
        reliabilityTier: "conditional",
        from: cardEnd(prodFact),
        to: abEnd(outlet, "costs/0"),
        objectOracleIds: [prodFact.oracleId, outlet.fact.oracleId],
        conditions: [
          `Ramp funds repeatable activated ability (${outlet.ab.costs?.raw ?? "mana cost"})`,
        ],
        event: "accelerates-activation",
      });
    }
  }

  // ---------- Phase 3: Native Anti-Synergy Families ----------
  for (const rec of records) {
    const frontText = rec.fact.faces[0]?.oracleText ?? "";
    const bulkOwnGyReset =
      /\bshuffle (?:your|all cards from your) graveyard into your library\b|\bexile all cards from your graveyard\b/i.test(
        frontText,
      );
    if (bulkOwnGyReset) {
      for (const cons of gyConsumers) {
        addRelation({
          family: "shared-graveyard-card",
          polarity: "anti-synergy",
          reliabilityTier: "contested",
          from: abEnd(rec, "instructions/0"),
          to: abEnd(cons.rec, `instructions/${cons.opIdx}`),
          objectOracleIds: [rec.fact.oracleId, cons.rec.fact.oracleId],
          conditions: [
            "Bulk graveyard shuffle/exile empties your graveyard needed by recursion/graveyard payoffs.",
          ],
          event: "competing-graveyard-access",
        });
      }
    }

    for (let opIdx = 0; opIdx < rec.ops.length; opIdx += 1) {
      const op = rec.ops[opIdx];

      // 3.1 Symmetric global graveyard exile replacement (`Rest in Peace`, `Leyline` if symmetric) vs gyConsumers
      if (
        op.op === "replacement-skip-or-modify" &&
        /\bgraveyard\b.*\bexile\b/i.test(op.statement) &&
        !/\bopponent/i.test(op.statement)
      ) {
        for (const cons of gyConsumers) {
          addRelation({
            family: "shared-graveyard-card",
            polarity: "anti-synergy",
            reliabilityTier: "contested",
            from: abEnd(rec, `instructions/${opIdx}`),
            to: abEnd(cons.rec, `instructions/${cons.opIdx}`),
            objectOracleIds: [rec.fact.oracleId, cons.rec.fact.oracleId],
            conditions: ["Global graveyard-exile replacement disables your graveyard recursion."],
            event: "gy-exile-replacement-conflict",
          });
        }
      }

      // 3.2 Symmetric Stax locks (`S:CantActivate` like Collector Ouphe / Null Rod, symmetric spell caps like Rule of Law / Archon of Emeria, `Skip your draw step`)
      if (
        op.op === "stax-restriction" &&
        !isOpponentOnlySelector(op.selector) &&
        !/\bopponent/i.test(op.statement)
      ) {
        if (op.forgeVerb === "S:CantActivate" && op.selector) {
          const affectedPermanents = evaluateForgeSelectorPool(op.selector, permanentCards, {
            sourceOracleId: rec.fact.oracleId,
            zone: "battlefield",
          }).matchingOracleIds;
          for (const id of affectedPermanents) {
            const targetIr = forgeCardsByOracle.get(id);
            const targetFact = factById.get(id);
            if (!targetIr || !targetFact) continue;
            // CR 113.6: battlefield activation locks ignore hand-only discard/cycling abilities
            const hasBattlefieldActivated = targetIr.faces.some((f) =>
              f.abilities.some(
                (a) =>
                  a.kind === "activated" &&
                  !(
                    a.costs?.items.some((c) => c.kind === "discard" && c.isSelf) &&
                    !a.costs.tapsSelf &&
                    !a.costs.sacrificesSelf
                  ),
              ),
            );
            if (!hasBattlefieldActivated) continue;
            addRelation({
              family: "stax-self-conflict",
              polarity: "anti-synergy",
              reliabilityTier: "contested",
              from: abEnd(rec, `instructions/${opIdx}`),
              to: cardEnd(targetFact),
              objectOracleIds: [rec.fact.oracleId, targetFact.oracleId],
              conditions: [op.statement],
              event: "stax-locks-own-activated",
            });
          }
        }
        const isSymmetricSpellCap =
          (op.forgeVerb === "S:CantBeCast" ||
            op.forgeVerb === "S:CastLimit" ||
            /\beach player.*can't cast more than one\b/i.test(`${op.statement} ${frontText}`)) &&
          !/\b(?:each|your)\s+opponents?\s+can't\b/i.test(frontText);
        if (isSymmetricSpellCap) {
          for (const trig of castTriggers) {
            addRelation({
              family: "stax-self-conflict",
              polarity: "anti-synergy",
              reliabilityTier: "contested",
              from: abEnd(rec, `instructions/${opIdx}`),
              to: abEnd(trig.rec, "events/0"),
              objectOracleIds: [rec.fact.oracleId, trig.rec.fact.oracleId],
              conditions: [
                "Symmetric spell-per-turn cap restricts multi-spell cast-trigger engines.",
              ],
              event: "spell-cap-vs-cast-engine",
            });
          }
        }
      }

      if (
        op.op === "replacement-skip-or-modify" &&
        /\bskip your draw step\b/i.test(`${op.statement} ${frontText}`)
      ) {
        for (const dt of drawTriggers) {
          addRelation({
            family: "stax-self-conflict",
            polarity: "anti-synergy",
            reliabilityTier: "contested",
            from: abEnd(rec, `instructions/${opIdx}`),
            to: abEnd(dt.rec, "events/0"),
            objectOracleIds: [rec.fact.oracleId, dt.rec.fact.oracleId],
            conditions: ["Skipping your draw step reduces natural draw-trigger velocity."],
            event: "draw-step-skip-conflict",
          });
        }
      }

      // 3.3 Symmetric mass board wipes vs own matching permanent density (>= 12 matching permanents)
      if (
        (op.op === "interaction-destroy-removal" ||
          op.op === "interaction-exile-removal" ||
          (op.op === "pump-modify-pt" && Boolean(op.toughnessDelta?.trim().startsWith("-")))) &&
        op.isMassEffect &&
        !isOpponentOnlySelector(op.selector)
      ) {
        const affected = op.selector
          ? evaluateForgeSelectorPool(op.selector, permanentCards, {
              sourceOracleId: rec.fact.oracleId,
              zone: "battlefield",
            }).matchingOracleIds
          : creatureCards.map((c) => c.oracleId);
        if (affected.length >= 12) {
          for (const id of affected.slice(0, 15)) {
            const victim = factById.get(id);
            if (!victim) continue;
            addRelation({
              family: "symmetric-wipe-exposure",
              polarity: "anti-synergy",
              reliabilityTier: "contested",
              from: abEnd(rec, `instructions/${opIdx}`),
              to: cardEnd(victim),
              objectOracleIds: [rec.fact.oracleId, victim.oracleId],
              conditions: [op.statement],
              event: "symmetric-wipe-exposes-own-board",
            });
          }
        }
      }
    }
  }

  // ---------- Phase 4: Reuse existing deterministic Chain, Loop, Anchor & Scoring Synthesis ----------
  const commanderFacts = effectiveFacts.filter((f) => f.zone === "command");
  const commanderMaxManaValue =
    commanderFacts.length > 0 ? Math.max(...commanderFacts.map((f) => f.manaValue)) : undefined;
  const synthCtx: MechanismEngineContext = {
    basic,
    effectiveFacts,
    factById,
    commanderFacts,
    commanderMaxManaValue,
    cardsByType: new Map(),
    permanentCards,
    spellCards,
    planeswalkerCards,
    sagaCards: [],
    projections: [],
    entries: synthEntries,
    entriesByOracle: new Map(),
    byOp: new Map(),
    triggers: [],
    castHistoryGuardedDefs: new Set(),
    oneShotDefIds,
    tokenCreators: [],
    sacConsumers: [],
    destroyOps: [],
    copyPermanentOps: [],
    gyReturnOps: [],
    relationsByPair,
    spend,
    getComparisons: () => comparisons,
    addRelation,
    cardEnd,
    abEnd: (item, suffix) => ({
      oracleId: item.fact.oracleId,
      definitionId: item.definitionId,
      pointer: `${item.pointer}/${suffix}`,
    }),
    cardTextEnd: (fact, suffix) => ({
      oracleId: fact.oracleId,
      definitionId: null,
      pointer: `/faces/0/${suffix}`,
    }),
  };

  return synthesizeChainsAndAnchors(synthCtx);
}
